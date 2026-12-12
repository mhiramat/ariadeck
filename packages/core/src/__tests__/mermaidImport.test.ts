import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BoardGraphService } from '../service/BoardGraphService.js';
import { InMemoryStorageAdapter } from '../storage/InMemoryStorageAdapter.js';
import { parseMermaidFlowchart } from '../export/mermaidImport.js';
import { hasTemporalCycle } from '../timeline/timelineLayout.js';
import { NotFoundError, ValidationError } from '../errors.js';
import type { GraphEvent } from '../events/GraphEventBus.js';

describe('Mermaid Board Import', () => {
  let storage: InMemoryStorageAdapter;
  let service: BoardGraphService;

  beforeEach(async () => {
    storage = new InMemoryStorageAdapter();
    await storage.initialize();
    service = new BoardGraphService(storage, {
      deviceId: 'ariadeck-test',
      now: () => '2026-06-01T12:00:00.000Z',
    });
  });

  afterEach(async () => {
    await storage.close();
  });

  it('round-trips an Ariadeck exported flow board with steps, statuses, card types, and edges', async () => {
    const board = await service.createBoard({
      title: 'Plot Flow',
      boardType: 'flow',
    });
    const c1 = await service.createCard({
      boardId: board.id,
      title: 'Act 1: "Opening" & <Scene>',
      cardType: 'plot_event',
      status: 'done',
    });
    const c2 = await service.createCard({
      boardId: board.id,
      title: 'Act 2: Conflict',
      cardType: 'task',
      status: 'in_progress',
    });
    const c3 = await service.createCard({
      boardId: board.id,
      title: 'Side Note',
      cardType: 'note',
      status: 'archived',
    });

    await service.connectCards(board.id, c1.id, c2.id, 'causes');
    await service.connectCards(board.id, c2.id, c1.id, 'jump_back', {
      label: 'Time reset',
    });
    await service.connectCards(board.id, c1.id, c3.id, 'relates_to', {
      color: '#ec4899',
    });

    const exported = await service.exportBoardToMermaid(board.id, {
      direction: 'LR',
      groupByStep: true,
      includeStyles: true,
      includeStatus: true,
    });

    const imported = await service.importBoardFromMermaid(exported.mermaid);

    expect(imported.mode).toBe('create');
    expect(imported.boardType).toBe('flow');
    expect(imported.direction).toBe('LR');
    expect(imported.warnings).toEqual([]);
    expect(imported.graph.board.title).toBe('Plot Flow');
    expect(imported.graph.board.boardType).toBe('flow');
    expect(imported.graph.cards).toHaveLength(3);
    expect(imported.graph.edges).toHaveLength(3);

    const byTitle = new Map(imported.graph.cards.map((c) => [c.title, c]));
    const importedAct1 = byTitle.get('Act 1: "Opening" & <Scene>');
    const importedAct2 = byTitle.get('Act 2: Conflict');
    const importedNote = byTitle.get('Side Note');

    expect(importedAct1).toBeDefined();
    expect(importedAct1?.cardType).toBe('plot_event');
    expect(importedAct1?.status).toBe('done');
    expect(importedAct1?.timelineOrder).toBe(0);
    expect(importedAct1?.tags).toEqual([]);

    expect(importedAct2?.cardType).toBe('task');
    expect(importedAct2?.status).toBe('in_progress');
    expect(importedAct2?.timelineOrder).toBe(1);

    expect(importedNote?.cardType).toBe('note');
    expect(importedNote?.status).toBe('archived');
    expect(importedNote?.timelineOrder).toBe(0);

    const causesEdge = imported.graph.edges.find((e) => e.relationType === 'causes');
    expect(causesEdge?.sourceCardId).toBe(importedAct1!.id);
    expect(causesEdge?.targetCardId).toBe(importedAct2!.id);
    expect(causesEdge?.label).toBeUndefined();
    expect(causesEdge?.color).toBeNull();

    const jumpBackEdge = imported.graph.edges.find((e) => e.relationType === 'jump_back');
    expect(jumpBackEdge?.sourceCardId).toBe(importedAct2!.id);
    expect(jumpBackEdge?.targetCardId).toBe(importedAct1!.id);
    expect(jumpBackEdge?.label).toBe('Time reset');
    expect(jumpBackEdge?.styleVariant).toBe('dashed');

    const relatesEdge = imported.graph.edges.find((e) => e.relationType === 'relates_to');
    expect(relatesEdge?.color).toBe('#ec4899');
    expect(hasTemporalCycle(imported.graph.cards, imported.graph.edges)).toBe(false);
  });

  it('round-trips an Ariadeck exported flat board with directed, bidirectional, and undirected edges', async () => {
    const board = await service.createBoard({
      title: 'Architecture Map',
      boardType: 'flat',
    });
    const a = await service.createCard({ boardId: board.id, title: 'Core', cardType: 'idea' });
    const b = await service.createCard({ boardId: board.id, title: 'Desktop', cardType: 'task' });
    const c = await service.createCard({ boardId: board.id, title: 'MCP Server', cardType: 'note' });

    await service.connectCards(board.id, a.id, b.id, 'custom', {
      direction: 'directed',
      label: 'renders',
    });
    await service.connectCards(board.id, b.id, c.id, 'relates_to', {
      direction: 'bidirectional',
      label: 'HTTP/SSE',
    });
    await service.connectCards(board.id, a.id, c.id, 'custom', {
      direction: 'undirected',
      styleVariant: 'dashed',
    });

    const exported = await service.exportBoardToMermaid(board.id);
    const imported = await service.importBoardFromMermaid(exported.mermaid);

    expect(imported.boardType).toBe('flat');
    expect(imported.graph.board.title).toBe('Architecture Map');
    expect(imported.graph.cards).toHaveLength(3);
    expect(imported.graph.edges).toHaveLength(3);

    expect(imported.graph.edges.some((e) => e.direction === 'bidirectional' && e.label === 'HTTP/SSE')).toBe(
      true
    );
    expect(imported.graph.edges.some((e) => e.direction === 'undirected' && e.styleVariant === 'dashed')).toBe(
      true
    );
    expect(imported.graph.edges.some((e) => e.direction === 'directed' && e.label === 'renders')).toBe(
      true
    );
  });

  it('parses general Mermaid syntax including shapes, multiline labels, chains, &, inline labels, and semicolons', () => {
    const mermaid = `
      graph TD
        start([Start Process<br/>Initial setup<br/>Check env]):::card_task --> check{Valid &amp; Ready?};
        check -- Yes --> build[(Build Artifact)] & notify((Notify Team));
        check -. No .-> retry[Retry Step]
        build ==>|deploy| prod[[Production]]
    `;

    const parsed = parseMermaidFlowchart(mermaid, {
      title: 'CI Pipeline',
      defaultCardType: 'note',
    });

    expect(parsed.title).toBe('CI Pipeline');
    expect(parsed.boardType).toBe('flow');
    expect(parsed.direction).toBe('TD');
    expect(parsed.warnings).toEqual([]);
    expect(parsed.nodes).toHaveLength(6);
    expect(parsed.edges).toHaveLength(5);

    const startNode = parsed.nodes.find((n) => n.mermaidId === 'start');
    expect(startNode?.title).toBe('Start Process');
    expect(startNode?.content).toBe('Initial setup\nCheck env');
    expect(startNode?.cardType).toBe('task');

    const checkNode = parsed.nodes.find((n) => n.mermaidId === 'check');
    expect(checkNode?.title).toBe('Valid & Ready?');
    expect(checkNode?.cardType).toBe('note');

    const retryEdge = parsed.edges.find((e) => e.targetMermaidId === 'retry');
    expect(retryEdge?.relationType).toBe('relates_to');
    expect(retryEdge?.styleVariant).toBe('dashed');
    expect(retryEdge?.label).toBe('No');

    const deployEdge = parsed.edges.find((e) => e.targetMermaidId === 'prod');
    expect(deployEdge?.relationType).toBe('blocks');
    expect(deployEdge?.label).toBe('deploy');

    // TD layout should progress downwards along Y
    const prodNode = parsed.nodes.find((n) => n.mermaidId === 'prod')!;
    expect(prodNode.posY).toBeGreaterThan(startNode!.posY);
  });

  it('auto-detects flat board when undirected or bidirectional edges are present', () => {
    const parsed = parseMermaidFlowchart(`
      flowchart LR
        A[Service A] <-->|sync| B[Service B]
        B --- C[Cache]
    `);

    expect(parsed.boardType).toBe('flat');
    expect(parsed.warnings).toEqual([]);
    expect(parsed.edges.find((e) => e.direction === 'bidirectional')?.label).toBe('sync');
    expect(parsed.edges.find((e) => e.direction === 'undirected')).toBeDefined();
  });

  it('converts cyclic edges and self-loops to jump_back with warnings on flow boards', async () => {
    const mermaid = `
      flowchart LR
        A[Draft] --> B[Review] --> C[Revise]
        C -->|needs rework| A
        B --> B
    `;

    const imported = await service.importBoardFromMermaid(mermaid, {
      title: 'Review Loop',
      boardType: 'flow',
    });

    expect(imported.boardType).toBe('flow');
    expect(imported.warnings.some((w) => w.includes('Converted cyclic edge'))).toBe(true);
    expect(imported.warnings.some((w) => w.includes('Converted self-loop'))).toBe(true);
    expect(hasTemporalCycle(imported.graph.cards, imported.graph.edges)).toBe(false);

    const jumpBacks = imported.graph.edges.filter((e) => e.relationType === 'jump_back');
    expect(jumpBacks).toHaveLength(2);
    expect(jumpBacks.some((e) => e.label === 'needs rework')).toBe(true);
  });

  it('normalizes incompatible edges when forcing flow or flat board types', () => {
    const forcedFlow = parseMermaidFlowchart(
      `flowchart LR\n  A[One] <--> B[Two]`,
      { boardType: 'flow' }
    );
    expect(forcedFlow.boardType).toBe('flow');
    expect(forcedFlow.edges[0]?.direction).toBe('directed');
    expect(forcedFlow.warnings.some((w) => w.includes('Converted bidirectional edge'))).toBe(true);

    const forcedFlat = parseMermaidFlowchart(
      `flowchart LR\n  A[One] -.->|"↩ loop"| A`,
      { boardType: 'flat' }
    );
    expect(forcedFlat.boardType).toBe('flat');
    expect(forcedFlat.edges[0]?.relationType).toBe('relates_to');
    expect(forcedFlat.warnings.some((w) => w.includes('Converted jump_back edge'))).toBe(true);
  });

  it('maps nested subgraphs to card tags while treating step_N subgraphs as timelineOrder', () => {
    const mermaid = `
      flowchart LR
        subgraph backend ["Backend Services"]
          subgraph auth [Auth Module]
            A[Login API]
          end
          B[Database]
        end
        A --> B
    `;

    const parsed = parseMermaidFlowchart(mermaid);
    const login = parsed.nodes.find((n) => n.mermaidId === 'A');
    const db = parsed.nodes.find((n) => n.mermaidId === 'B');

    expect(login?.tags).toEqual(['Backend Services', 'Auth Module']);
    expect(login?.timelineOrder).toBeNull();
    expect(db?.tags).toEqual(['Backend Services']);
  });

  it('extracts flowchart blocks from Markdown, skips non-flowchart diagrams, and supports blockIndex', () => {
    const markdown = `
# Architecture Notes

\`\`\`mermaid
sequenceDiagram
  Alice->>Bob: Hello
\`\`\`

\`\`\`mermaid
flowchart LR
  A[First Flow] --> B[End First]
\`\`\`

\`\`\`mermaid
graph TD
  X[Second Flow] --> Y[End Second]
\`\`\`
    `;

    const first = parseMermaidFlowchart(markdown);
    expect(first.blocks).toHaveLength(2);
    expect(first.selectedBlockIndex).toBe(0);
    expect(first.nodes.map((n) => n.title)).toEqual(['First Flow', 'End First']);
    expect(first.warnings.some((w) => w.includes('Skipped 1 non-flowchart'))).toBe(true);
    expect(first.warnings.some((w) => w.includes('Found 2 Mermaid flowchart blocks'))).toBe(true);

    const second = parseMermaidFlowchart(markdown, { blockIndex: 1 });
    expect(second.selectedBlockIndex).toBe(1);
    expect(second.direction).toBe('TD');
    expect(second.nodes.map((n) => n.title)).toEqual(['Second Flow', 'End Second']);
  });

  it('skips unsupported directives with warnings in best-effort mode and rejects invalid inputs', () => {
    const mermaid = `
      %%{init: {'theme': 'dark'}}%%
      flowchart LR
        A[Alpha] --> B[Beta]
        style A fill:#f9f
        click B "https://example.com"
        ??? invalid syntax line
    `;

    const parsed = parseMermaidFlowchart(mermaid);
    expect(parsed.nodes).toHaveLength(2);
    expect(parsed.edges).toHaveLength(1);
    expect(parsed.warnings.length).toBeGreaterThanOrEqual(4);

    expect(() => parseMermaidFlowchart('')).toThrow(ValidationError);
    expect(() =>
      parseMermaidFlowchart('sequenceDiagram\n  Alice->>Bob: Hi')
    ).toThrow(ValidationError);
    expect(() => parseMermaidFlowchart('flowchart LR\n  %% empty')).toThrow(ValidationError);
  });

  it('respects RL and BT orientation directions during automatic layout', () => {
    const rl = parseMermaidFlowchart('flowchart RL\n  A[First] --> B[Second]');
    const rlA = rl.nodes.find((n) => n.mermaidId === 'A')!;
    const rlB = rl.nodes.find((n) => n.mermaidId === 'B')!;
    expect(rlA.posX).toBeGreaterThan(rlB.posX);

    const bt = parseMermaidFlowchart('flowchart BT\n  A[Bottom] --> B[Top]');
    const btA = bt.nodes.find((n) => n.mermaidId === 'A')!;
    const btB = bt.nodes.find((n) => n.mermaidId === 'B')!;
    expect(btA.posY).toBeGreaterThan(btB.posY);
  });

  it('appends imported cards and edges below existing cards without overwriting when targetBoardId is set', async () => {
    const board = await service.createBoard({
      title: 'Existing Flow',
      boardType: 'flow',
    });
    const existing = await service.createCard({
      boardId: board.id,
      title: 'Existing Root',
      posX: 120,
      posY: 200,
    });

    const events: GraphEvent[] = [];
    service.eventBus.subscribe((ev) => events.push(ev));

    const result = await service.importBoardFromMermaid(
      `
      flowchart LR
        N1[New Step 1] <--> N2[New Step 2]
      `,
      { targetBoardId: board.id, defaultCardType: 'task' }
    );

    expect(result.mode).toBe('append');
    expect(result.boardType).toBe('flow');
    expect(result.importedCardIds).toHaveLength(2);
    expect(result.importedEdgeIds).toHaveLength(1);
    expect(result.graph.cards).toHaveLength(3);
    expect(result.warnings.some((w) => w.includes('Converted bidirectional edge'))).toBe(true);

    const importedCards = result.graph.cards.filter((c) => c.id !== existing.id);
    for (const card of importedCards) {
      expect(card.posY).toBeGreaterThanOrEqual(existing.posY + 128 + 96);
      expect(card.cardType).toBe('task');
    }
    const minImportedX = Math.min(...importedCards.map((c) => c.posX));
    expect(minImportedX).toBe(existing.posX);

    expect(events.some((e) => e.type === 'card:created')).toBe(true);
    expect(events.some((e) => e.type === 'edge:created')).toBe(true);

    await expect(
      service.importBoardFromMermaid('flowchart LR\n  A[One]', {
        targetBoardId: 'non-existent-board',
      })
    ).rejects.toThrow(NotFoundError);
  });
});
