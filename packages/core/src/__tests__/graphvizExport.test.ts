import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BoardGraphService } from '../service/BoardGraphService.js';
import { InMemoryStorageAdapter } from '../storage/InMemoryStorageAdapter.js';
import { buildGraphvizExportFilename } from '../export/graphvizExport.js';

describe('Graphviz DOT Board Export', () => {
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

  it('builds deterministic .dot export filenames', () => {
    expect(buildGraphvizExportFilename('System Graph #1')).toBe('ariadeck-system-graph-1.dot');
    expect(buildGraphvizExportFilename('日本語')).toBe('ariadeck-board.dot');
  });

  it('exports a flow board with step clusters, constraint=false loops, and proper DOT escaping', async () => {
    const board = await service.createBoard({
      title: 'Release "Alpha" Pipeline',
      boardType: 'flow',
    });
    const c1 = await service.createCard({
      boardId: board.id,
      title: 'Build "Core"\\Package',
      cardType: 'task',
      status: 'done',
      tags: ['ci', 'core'],
    });
    const c2 = await service.createCard({
      boardId: board.id,
      title: 'Publish Artifacts',
      cardType: 'plot_event',
      status: 'todo',
    });

    await service.connectCards(board.id, c1.id, c2.id, 'blocks');
    await service.connectCards(board.id, c2.id, c1.id, 'jump_back', {
      label: 'Retry on fail',
    });

    const result = await service.exportBoardToDot(board.id, {
      rankdir: 'TB',
      theme: 'dark',
      groupByStep: true,
      includeMetadata: true,
    });

    expect(result.filename).toBe('ariadeck-release-alpha-pipeline.dot');
    expect(result.dot).toContain('digraph "Release \\"Alpha\\" Pipeline"');
    expect(result.dot).toContain('rankdir=TB');
    expect(result.dot).toContain('bgcolor="#020617"');
    expect(result.dot).toContain('subgraph cluster_step_1');
    expect(result.dot).toContain('subgraph cluster_step_2');
    expect(result.dot).toContain('Build \\"Core\\"\\\\Package\\n[task | done]\\n#ci #core');
    expect(result.dot).toContain('style=dashed');
    expect(result.dot).toContain('constraint=false');
    expect(result.dot).toContain('label="↩ Retry on fail"');
  });

  it('exports a flat board with dir=both/none and optional pinned neato positions', async () => {
    const board = await service.createBoard({
      title: 'Character Relations',
      boardType: 'flat',
    });
    const a = await service.createCard({
      boardId: board.id,
      title: 'Alice',
      posX: 144,
      posY: 72,
    });
    const b = await service.createCard({
      boardId: board.id,
      title: 'Bob',
      posX: 360,
      posY: 216,
    });

    await service.connectCards(board.id, a.id, b.id, 'relates_to', {
      direction: 'bidirectional',
      label: 'allies',
      styleVariant: 'dotted',
    });

    const result = await service.exportBoardToDot(board.id, {
      preservePositions: true,
      theme: 'light',
      includeMetadata: false,
    });

    expect(result.dot).toContain('layout=neato');
    expect(result.dot).toContain('neato -n -Tsvg');
    expect(result.dot).toContain('pos="2.00,-1.00!"');
    expect(result.dot).toContain('pos="5.00,-3.00!"');
    expect(result.dot).toContain('dir=both');
    expect(result.dot).toContain('style=dotted');
    expect(result.dot).toContain('label="allies"');
    expect(result.dot).not.toContain('[idea | todo]');
  });
});
