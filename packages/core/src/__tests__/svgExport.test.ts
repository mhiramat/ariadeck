import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BoardGraphService } from '../service/BoardGraphService.js';
import { InMemoryStorageAdapter } from '../storage/InMemoryStorageAdapter.js';
import { buildPngExportFilename, buildSvgExportFilename } from '../export/svgExport.js';

describe('SVG Snapshot Export', () => {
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

  it('builds deterministic .svg and .png export filenames', () => {
    expect(buildSvgExportFilename('Act 1: Storyboard')).toBe('ariadeck-act-1-storyboard.svg');
    expect(buildPngExportFilename('Act 1: Storyboard')).toBe('ariadeck-act-1-storyboard.png');
  });

  it('renders a standalone graph-view SVG with Bezier edges, jump_back arcs, XML escaping, and cover images', async () => {
    const board = await service.createBoard({
      title: 'Plot & <Scene> Snapshot',
      boardType: 'flow',
    });
    const c1 = await service.createCard({
      boardId: board.id,
      title: 'Hero arrives <Act 1>',
      content: '**Bold** intro with [link](https://example.com) and 日本語テキスト',
      cardType: 'plot_event',
      displayMode: 'image_cover',
      status: 'done',
      tags: ['act1', 'hero', 'intro', 'extra'],
      posX: 80,
      posY: 100,
    });
    const c2 = await service.createCard({
      boardId: board.id,
      title: 'Vault Trap',
      content: 'Resets sequence',
      cardType: 'task',
      status: 'in_progress',
      posX: 440,
      posY: 100,
    });

    await service.connectCards(board.id, c1.id, c2.id, 'causes');
    await service.connectCards(board.id, c2.id, c1.id, 'jump_back', {
      label: 'Retry loop',
    });

    const att = await service.addAttachment({
      boardId: board.id,
      cardId: c1.id,
      kind: 'image',
      localUri: 'originals/dummy.png',
      mimeType: 'image/png',
      isCover: true,
    });

    const fakeDataUri = 'data:image/png;base64,iVBORw0KGgo=';
    const result = await service.exportBoardToSvg(board.id, {
      view: 'graph',
      theme: 'dark',
      imageDataUris: { [att.id]: fakeDataUri },
    });

    expect(result.filename).toBe('ariadeck-plot-scene-snapshot.svg');
    expect(result.width).toBeGreaterThan(480);
    expect(result.height).toBeGreaterThan(240);
    expect(result.svg).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(result.svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(result.svg).not.toContain('<foreignObject');
    expect(result.svg).toContain('Plot &amp; &lt;Scene&gt; Snapshot');
    expect(result.svg).toContain('Hero arrives &lt;Act 1&gt;');
    expect(result.svg).toContain('↩ Retry loop');
    expect(result.svg).toContain(`href="${fakeDataUri}"`);
    expect(result.svg).toContain('marker-end="url(#ariadeck-arrow-');
    expect(result.svg).toContain('+1');
  });

  it('renders timeline view in light theme for flow boards', async () => {
    const board = await service.createBoard({
      title: 'Timeline Snap',
      boardType: 'flow',
    });
    const c1 = await service.createCard({
      boardId: board.id,
      title: 'Step One',
      cardType: 'task',
    });
    const c2 = await service.createCard({
      boardId: board.id,
      title: 'Step Two',
      cardType: 'task',
    });
    await service.connectCards(board.id, c1.id, c2.id, 'blocks');
    await service.computeTimelineLayout(board.id);

    const result = await service.exportBoardToSvg(board.id, {
      view: 'timeline',
      theme: 'light',
      includeBackgroundGrid: false,
    });

    expect(result.svg).toContain('fill="#ffffff"');
    expect(result.svg).toContain('Step 1');
    expect(result.svg).toContain('Step 2');
    expect(result.svg).not.toContain('url(#ariadeck-dot-grid)');
  });

  it('renders an empty board placeholder cleanly', async () => {
    const board = await service.createBoard({ title: 'Empty' });
    const result = await service.exportBoardToSvg(board.id);

    expect(result.width).toBe(600);
    expect(result.height).toBeGreaterThan(200);
    expect(result.svg).toContain('Empty board');
  });

  it('wraps long edge labels across multiple lines at 80% of card width', async () => {
    const board = await service.createBoard({ title: 'Long Edge Label' });
    const c1 = await service.createCard({ boardId: board.id, title: 'Source', posX: 80, posY: 80 });
    const c2 = await service.createCard({ boardId: board.id, title: 'Target', posX: 480, posY: 80 });
    await service.connectCards(board.id, c1.id, c2.id, 'blocks', {
      label: 'Requires thorough architecture review and approval before deployment proceeds',
    });

    const result = await service.exportBoardToSvg(board.id);
    expect(result.svg).toContain('<tspan ');
    expect(result.svg).toContain('dy="13"');
  });
});
