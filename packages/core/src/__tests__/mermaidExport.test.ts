import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BoardGraphService } from '../service/BoardGraphService.js';
import { InMemoryStorageAdapter } from '../storage/InMemoryStorageAdapter.js';
import { buildMermaidExportFilename } from '../export/mermaidExport.js';

describe('Mermaid Board Export', () => {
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

  it('builds deterministic .mmd export filenames', () => {
    expect(buildMermaidExportFilename('Release Roadmap v2!')).toBe(
      'ariadeck-release-roadmap-v2.mmd'
    );
    expect(buildMermaidExportFilename('   ')).toBe('ariadeck-board.mmd');
  });

  it('exports a flow board with topological ordering, jump_back loops, escaping, and styles', async () => {
    const board = await service.createBoard({
      title: 'Plot Flow',
      boardType: 'flow',
    });
    const c1 = await service.createCard({
      boardId: board.id,
      title: 'Act 1: "Opening" <Scene>',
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
    });

    await service.connectCards(board.id, c1.id, c2.id, 'causes');
    await service.connectCards(board.id, c2.id, c1.id, 'jump_back', {
      label: 'Time reset',
    });
    await service.connectCards(board.id, c1.id, c3.id, 'relates_to');

    const result = await service.exportBoardToMermaid(board.id, {
      direction: 'LR',
      groupByStep: true,
      includeStyles: true,
      includeStatus: true,
    });

    expect(result.filename).toBe('ariadeck-plot-flow.mmd');
    expect(result.mermaid).toContain('flowchart LR');
    expect(result.mermaid).toContain('subgraph step_1["Step 1"]');
    expect(result.mermaid).toContain('subgraph step_2["Step 2"]');
    expect(result.mermaid).toContain('#quot;Opening#quot; &lt;Scene&gt;<br/>[done]');
    expect(result.mermaid).toContain('-->|"causes"|');
    expect(result.mermaid).toContain('-.->|"↩ Time reset"|');
    expect(result.mermaid).toContain('-.->|"relates_to"|');
    expect(result.mermaid).toContain('classDef card_plot_event');
    expect(result.mermaid).toContain('classDef card_task');
    expect(result.mermaid).toContain('linkStyle 0');
  });

  it('exports a flat board with directed, bidirectional, and undirected edges', async () => {
    const board = await service.createBoard({
      title: 'Architecture Map',
      boardType: 'flat',
    });
    const a = await service.createCard({
      boardId: board.id,
      title: 'Core',
      cardType: 'idea',
      posX: 100,
      posY: 100,
    });
    const b = await service.createCard({
      boardId: board.id,
      title: 'Desktop',
      cardType: 'task',
      posX: 400,
      posY: 100,
    });
    const c = await service.createCard({
      boardId: board.id,
      title: 'MCP',
      cardType: 'note',
      posX: 400,
      posY: 300,
    });

    await service.connectCards(board.id, a.id, b.id, 'custom', {
      direction: 'directed',
      label: 'imports',
      styleVariant: 'solid',
    });
    await service.connectCards(board.id, b.id, c.id, 'relates_to', {
      direction: 'bidirectional',
      label: 'SSE sync',
      styleVariant: 'dashed',
    });
    await service.connectCards(board.id, a.id, c.id, 'custom', {
      direction: 'undirected',
      label: 'shared schema',
      styleVariant: 'solid',
    });

    const result = await service.exportBoardToMermaid(board.id, {
      direction: 'TD',
      includeStyles: false,
    });

    expect(result.mermaid).toContain('flowchart TD');
    expect(result.mermaid).toContain('-->|"imports"|');
    expect(result.mermaid).toContain('<-.->|"SSE sync"|');
    expect(result.mermaid).toContain('---|"shared schema"|');
    expect(result.mermaid).not.toContain('classDef');
    expect(result.mermaid).not.toContain('linkStyle');
  });

  it('handles an empty board gracefully', async () => {
    const board = await service.createBoard({ title: 'Blank' });
    const result = await service.exportBoardToMermaid(board.id);

    expect(result.filename).toBe('ariadeck-blank.mmd');
    expect(result.mermaid).toContain('flowchart LR');
    expect(result.mermaid).toContain('%% Empty board');
  });
});
