import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BoardGraphService,
  BoardSyncEngine,
  InMemoryRemoteSyncAdapter,
  InMemoryStorageAdapter,
} from '@ariadeck/core';
import { createHttpApp } from '../httpServer.js';

describe('HTTP REST & SSE Bridge', () => {
  let service: BoardGraphService;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.initialize();
    service = new BoardGraphService(storage, { deviceId: 'ariadeck-test' });
    const syncEngine = new BoardSyncEngine(storage, new InMemoryRemoteSyncAdapter(), {
      deviceId: 'ariadeck-test',
      eventBus: service.eventBus,
    });
    const app = createHttpApp(service, { syncEngine });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('serves health check and board/card/edge REST lifecycle', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({ status: 'ok', service: 'ariadeck-mcp' });

    const createBoardRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Demo Board', description: 'Test board' }),
    });
    expect(createBoardRes.status).toBe(201);
    const { board } = (await createBoardRes.json()) as { board: { id: string } };

    const c1Res = await fetch(`${baseUrl}/api/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ boardId: board.id, title: 'Card 1', cardType: 'task' }),
    });
    const { card: c1 } = (await c1Res.json()) as { card: { id: string } };

    const c2Res = await fetch(`${baseUrl}/api/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ boardId: board.id, title: 'Card 2', cardType: 'idea' }),
    });
    const { card: c2 } = (await c2Res.json()) as { card: { id: string } };

    const edgeRes = await fetch(`${baseUrl}/api/edges`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        boardId: board.id,
        sourceCardId: c1.id,
        targetCardId: c2.id,
        relationType: 'blocks',
      }),
    });
    expect(edgeRes.status).toBe(201);
    const { edge: createdEdge } = (await edgeRes.json()) as { edge: { id: string } };

    // Update edge relationType and label via PATCH
    const patchEdgeRes = await fetch(`${baseUrl}/api/edges/${createdEdge.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ relationType: 'causes', label: 'triggers' }),
    });
    expect(patchEdgeRes.status).toBe(200);
    const { edge: patchedEdge } = (await patchEdgeRes.json()) as {
      edge: { relationType: string; label?: string };
    };
    expect(patchedEdge.relationType).toBe('causes');
    expect(patchedEdge.label).toBe('triggers');

    // Cyclic edge returns 409 Conflict
    const cyclicRes = await fetch(`${baseUrl}/api/edges`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        boardId: board.id,
        sourceCardId: c2.id,
        targetCardId: c1.id,
        relationType: 'blocks',
      }),
    });
    expect(cyclicRes.status).toBe(409);

    // Split card via REST
    const splitRes = await fetch(`${baseUrl}/api/cards/${c1.id}/split`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        linkMode: 'sequential',
        subCards: [
          { title: 'Sub 1', content: 'Part 1' },
          { title: 'Sub 2', content: 'Part 2' },
        ],
      }),
    });
    expect(splitRes.status).toBe(201);

    const graphRes = await fetch(`${baseUrl}/api/boards/${board.id}/graph`);
    const graph = (await graphRes.json()) as { cards: unknown[]; edges: unknown[] };
    expect(graph.cards).toHaveLength(3);
    expect(graph.edges).toHaveLength(2);

    // Compute timeline layout via REST
    const timelineRes = await fetch(`${baseUrl}/api/boards/${board.id}/timeline/compute`, {
      method: 'POST',
    });
    expect(timelineRes.status).toBe(200);
    const timeline = (await timelineRes.json()) as {
      steps: Array<{ step: number; cards: unknown[] }>;
      violations: unknown[];
    };
    expect(timeline.steps.map((s) => s.step)).toEqual([0, 1, 2]);
    expect(timeline.violations).toEqual([]);

    // Export board as Markdown via REST
    const exportRes = await fetch(`${baseUrl}/api/boards/${board.id}/export/markdown`);
    expect(exportRes.status).toBe(200);
    const exported = (await exportRes.json()) as { filename: string; markdown: string };
    expect(exported.filename).toBe('ariadeck-demo-board.md');
    expect(exported.markdown).toContain('## [Step 1] Sub 1');

    // Export board as JSON and re-import as a new board via REST
    const exportJsonRes = await fetch(`${baseUrl}/api/boards/${board.id}/export/json`);
    expect(exportJsonRes.status).toBe(200);
    const exportedJson = (await exportJsonRes.json()) as { filename: string; json: string };
    expect(exportedJson.filename).toBe('ariadeck-demo-board.json');

    const importRes = await fetch(`${baseUrl}/api/boards/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ json: exportedJson.json, titleOverride: 'Imported Copy' }),
    });
    expect(importRes.status).toBe(201);
    const { graph: importedGraph } = (await importRes.json()) as {
      graph: { board: { id: string; title: string }; cards: unknown[]; edges: unknown[] };
    };
    expect(importedGraph.board.id).not.toBe(board.id);
    expect(importedGraph.board.title).toBe('Imported Copy');
    expect(importedGraph.cards).toHaveLength(3);
    expect(importedGraph.edges).toHaveLength(2);

    // Invalid JSON payload returns 400
    const badImportRes = await fetch(`${baseUrl}/api/boards/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ json: '{"format":"bad"}' }),
    });
    expect(badImportRes.status).toBe(400);

    // Sync board & query conflicts via REST
    const syncRes = await fetch(`${baseUrl}/api/boards/${board.id}/sync`, { method: 'POST' });
    expect(syncRes.status).toBe(200);
    const conflictsRes = await fetch(`${baseUrl}/api/boards/${board.id}/conflicts`);
    expect(conflictsRes.status).toBe(200);
    expect(await conflictsRes.json()).toMatchObject({ conflicts: [], syncConfigured: true });
  });

  it('broadcasts GraphEventBus updates over SSE /api/events', async () => {
    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/api/events`, { signal: controller.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    // Read initial connected event
    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain('event: connected');

    // Trigger a mutation through BoardGraphService
    const board = await service.createBoard({ title: 'SSE Board' });

    const eventChunk = await reader.read();
    const text = decoder.decode(eventChunk.value);
    expect(text).toContain('event: graph');
    expect(text).toContain(board.id);

    controller.abort();
    await reader.cancel().catch(() => undefined);
  });

  it('exports boards in Mermaid, Graphviz DOT, SVG, and PNG formats via REST', async () => {
    const board = await service.createBoard({ title: 'Export Formats Demo' });
    const c1 = await service.createCard({
      boardId: board.id,
      title: 'Design Spec',
      content: 'Outline core APIs',
      posX: 80,
      posY: 80,
    });
    const c2 = await service.createCard({
      boardId: board.id,
      title: 'Implementation',
      content: 'Build and verify',
      posX: 420,
      posY: 80,
    });
    await service.connectCards(board.id, c1.id, c2.id, 'blocks');

    // Markdown with includeMermaid=true
    const mdRes = await fetch(
      `${baseUrl}/api/boards/${board.id}/export/markdown?includeMermaid=true`
    );
    expect(mdRes.status).toBe(200);
    const mdJson = (await mdRes.json()) as { markdown: string };
    expect(mdJson.markdown).toContain('```mermaid');

    // Mermaid JSON + raw
    const mmdRes = await fetch(
      `${baseUrl}/api/boards/${board.id}/export/mermaid?direction=TD&groupByStep=true`
    );
    expect(mmdRes.status).toBe(200);
    const mmdJson = (await mmdRes.json()) as { filename: string; mermaid: string };
    expect(mmdJson.filename).toBe('ariadeck-export-formats-demo.mmd');
    expect(mmdJson.mermaid).toContain('flowchart TD');

    const mmdRawRes = await fetch(
      `${baseUrl}/api/boards/${board.id}/export/mermaid?raw=true`
    );
    expect(mmdRawRes.status).toBe(200);
    expect(mmdRawRes.headers.get('content-disposition')).toContain('.mmd');

    // Graphviz DOT JSON + raw
    const dotRes = await fetch(
      `${baseUrl}/api/boards/${board.id}/export/dot?theme=dark&preservePositions=true`
    );
    expect(dotRes.status).toBe(200);
    const dotJson = (await dotRes.json()) as { filename: string; dot: string };
    expect(dotJson.filename).toBe('ariadeck-export-formats-demo.dot');
    expect(dotJson.dot).toContain('layout=neato');

    const dotRawRes = await fetch(`${baseUrl}/api/boards/${board.id}/export/dot?raw=true`);
    expect(dotRawRes.status).toBe(200);
    expect(dotRawRes.headers.get('content-type')).toContain('text/vnd.graphviz');

    // SVG JSON + raw
    const svgRes = await fetch(
      `${baseUrl}/api/boards/${board.id}/export/svg?view=timeline&theme=light`
    );
    expect(svgRes.status).toBe(200);
    const svgJson = (await svgRes.json()) as {
      filename: string;
      svg: string;
      width: number;
      height: number;
    };
    expect(svgJson.filename).toBe('ariadeck-export-formats-demo.svg');
    expect(svgJson.svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svgJson.width).toBeGreaterThan(400);

    const svgRawRes = await fetch(`${baseUrl}/api/boards/${board.id}/export/svg?raw=true`);
    expect(svgRawRes.status).toBe(200);
    expect(svgRawRes.headers.get('content-type')).toContain('image/svg+xml');

    // PNG JSON + raw binary
    const pngJsonRes = await fetch(
      `${baseUrl}/api/boards/${board.id}/export/png?scale=1&theme=dark`
    );
    expect(pngJsonRes.status).toBe(200);
    const pngJson = (await pngJsonRes.json()) as {
      filename: string;
      mimeType: string;
      width: number;
      height: number;
      base64: string;
    };
    expect(pngJson.filename).toBe('ariadeck-export-formats-demo.png');
    expect(pngJson.mimeType).toBe('image/png');
    expect(Buffer.from(pngJson.base64, 'base64').subarray(0, 4).toString('hex')).toBe('89504e47');

    const pngRawRes = await fetch(
      `${baseUrl}/api/boards/${board.id}/export/png?scale=1&raw=true`
    );
    expect(pngRawRes.status).toBe(200);
    expect(pngRawRes.headers.get('content-type')).toBe('image/png');
    const pngBytes = new Uint8Array(await pngRawRes.arrayBuffer());
    expect(Array.from(pngBytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it('serves built Desktop UI static assets when uiDir is configured without bypassing /api auth', async () => {
    const uiDir = await mkdtemp(join(tmpdir(), 'ariadeck-ui-test-'));
    let uiServer: Server | null = null;
    try {
      await writeFile(uiDir + '/index.html', '<!doctype html><title>Ariadeck UI</title>', 'utf-8');
      await writeFile(uiDir + '/favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf-8');

      const app = createHttpApp(service, {
        authToken: 'secret-token-123',
        uiDir,
      });
      uiServer = await new Promise<Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = uiServer.address() as AddressInfo;
      const uiUrl = `http://127.0.0.1:${addr.port}`;

      // Root HTML & favicon are publicly served so browser can load AuthGate
      const rootRes = await fetch(`${uiUrl}/`);
      expect(rootRes.status).toBe(200);
      expect(await rootRes.text()).toContain('Ariadeck UI');

      const iconRes = await fetch(`${uiUrl}/favicon.svg`);
      expect(iconRes.status).toBe(200);
      expect(iconRes.headers.get('content-type')).toContain('image/svg+xml');

      // SPA fallback serves index.html for client-side routes
      const spaRes = await fetch(`${uiUrl}/boards/some-id`);
      expect(spaRes.status).toBe(200);
      expect(await spaRes.text()).toContain('Ariadeck UI');

      // /api/* remains strictly protected by token auth and never falls back to index.html
      const apiRes = await fetch(`${uiUrl}/api/boards`);
      expect(apiRes.status).toBe(401);
    } finally {
      if (uiServer) {
        await new Promise<void>((resolve) => uiServer!.close(() => resolve()));
      }
      await rm(uiDir, { recursive: true, force: true });
    }
  });

  it('imports Mermaid flowcharts as new boards and appends to existing boards via REST', async () => {
    const createRes = await fetch(`${baseUrl}/api/boards/import/mermaid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mermaid: 'flowchart LR\n  A[Start] --> B[Middle]\n  B -->|retry| A',
        title: 'REST Mermaid Board',
        defaultCardType: 'task',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      mode: string;
      boardType: string;
      importedCardIds: string[];
      importedEdgeIds: string[];
      warnings: string[];
      graph: { board: { id: string; title: string }; cards: Array<{ cardType: string }>; edges: Array<{ relationType: string }> };
    };
    expect(created.mode).toBe('create');
    expect(created.boardType).toBe('flow');
    expect(created.graph.board.title).toBe('REST Mermaid Board');
    expect(created.importedCardIds).toHaveLength(2);
    expect(created.importedEdgeIds).toHaveLength(2);
    expect(created.graph.cards.every((c) => c.cardType === 'task')).toBe(true);
    expect(created.graph.edges.some((e) => e.relationType === 'jump_back')).toBe(true);
    expect(created.warnings.length).toBeGreaterThan(0);

    // Append into the newly created board
    const appendRes = await fetch(
      `${baseUrl}/api/boards/${created.graph.board.id}/import/mermaid`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mermaid: '```mermaid\nflowchart TD\n  X[Extra 1] --> Y[Extra 2]\n```',
          defaultCardType: 'note',
        }),
      }
    );
    expect(appendRes.status).toBe(200);
    const appended = (await appendRes.json()) as {
      mode: string;
      importedCardIds: string[];
      graph: { cards: unknown[] };
    };
    expect(appended.mode).toBe('append');
    expect(appended.importedCardIds).toHaveLength(2);
    expect(appended.graph.cards).toHaveLength(4);

    // Invalid payload returns 400
    const badRes = await fetch(`${baseUrl}/api/boards/import/mermaid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mermaid: 'sequenceDiagram\n  A->>B: Hi' }),
    });
    expect(badRes.status).toBe(400);

    // Missing board returns 404
    const missingRes = await fetch(`${baseUrl}/api/boards/does-not-exist/import/mermaid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mermaid: 'flowchart LR\n  A[One]' }),
    });
    expect(missingRes.status).toBe(404);
  });
});
