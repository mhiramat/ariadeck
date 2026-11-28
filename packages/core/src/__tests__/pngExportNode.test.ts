import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { BoardGraphService } from '../service/BoardGraphService.js';
import { MediaService } from '../service/mediaService.js';
import { InMemoryStorageAdapter } from '../storage/InMemoryStorageAdapter.js';
import { NodeMediaStorageAdapter } from '../media/NodeMediaStorageAdapter.js';
import {
  collectBoardCoverImageDataUris,
  renderBoardGraphToPng,
} from '../export/pngExportNode.js';

describe('Node PNG Snapshot Export', () => {
  let storage: InMemoryStorageAdapter;
  let service: BoardGraphService;
  let tempDir: string;
  let mediaStorage: NodeMediaStorageAdapter;
  let mediaService: MediaService;

  beforeEach(async () => {
    storage = new InMemoryStorageAdapter();
    await storage.initialize();
    service = new BoardGraphService(storage, {
      deviceId: 'ariadeck-test',
      now: () => '2026-06-01T12:00:00.000Z',
    });
    tempDir = await mkdtemp(join(tmpdir(), 'ariadeck-png-export-'));
    mediaStorage = new NodeMediaStorageAdapter(tempDir);
    mediaService = new MediaService(storage, service, mediaStorage, {
      deviceId: 'ariadeck-test',
      now: () => '2026-06-01T12:00:00.000Z',
    });
  });

  afterEach(async () => {
    await storage.close();
    await rm(tempDir, { recursive: true, force: true });
  });

  it('rasterizes a board graph with embedded cover image into a valid HiDPI PNG', async () => {
    const board = await service.createBoard({
      title: 'Visual Snapshot',
      boardType: 'flow',
    });

    const samplePng = await sharp({
      create: {
        width: 120,
        height: 80,
        channels: 4,
        background: { r: 56, g: 189, b: 248, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const { card: c1, attachment } = await mediaService.createImageCard({
      boardId: board.id,
      title: 'Cover Scene 日本語',
      bytes: new Uint8Array(samplePng),
      expectedMimeType: 'image/png',
      displayMode: 'image_cover',
      posX: 80,
      posY: 80,
    });
    const c2 = await service.createCard({
      boardId: board.id,
      title: 'Next Beat',
      content: 'Consequence card',
      posX: 420,
      posY: 120,
    });
    await service.connectCards(board.id, c1.id, c2.id, 'causes');

    const graph = await service.getBoardGraph(board.id);
    const imageDataUris = await collectBoardCoverImageDataUris(graph, mediaStorage);
    expect(imageDataUris[attachment.id]).toMatch(/^data:image\/png;base64,/);

    const png1x = await renderBoardGraphToPng(graph, {
      scale: 1,
      theme: 'dark',
      imageDataUris,
    });
    const png2x = await renderBoardGraphToPng(graph, {
      scale: 2,
      theme: 'light',
      imageDataUris,
    });

    expect(png1x.filename).toBe('ariadeck-visual-snapshot.png');
    expect(png1x.mimeType).toBe('image/png');
    // Verify PNG magic signature: 89 50 4E 47 0D 0A 1A 0A
    expect(Array.from(png1x.png.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(png2x.width).toBeGreaterThan(png1x.width * 1.8);
    expect(png2x.height).toBeGreaterThan(png1x.height * 1.8);
  });
});
