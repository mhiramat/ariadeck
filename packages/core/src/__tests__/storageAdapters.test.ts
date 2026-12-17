import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { InMemoryStorageAdapter } from '../storage/InMemoryStorageAdapter.js';
import { SqliteStorageAdapter } from '../storage/SqliteStorageAdapter.js';
import type { StorageAdapter } from '../storage/StorageAdapter.js';
import type { Board, Card, Edge, CardAttachment } from '../types/models.js';

const NOW = '2026-01-01T00:00:00.000Z';

function makeBoard(id = 'board-1'): Board {
  return {
    id,
    projectId: 'default',
    title: 'Project Alpha',
    description: 'Initial board',
    boardType: 'flow',
    isArchived: false,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  };
}

function makeCard(id: string, boardId = 'board-1'): Card {
  return {
    id,
    boardId,
    title: `Card ${id}`,
    content: 'Markdown body',
    cardType: 'task',
    displayMode: 'standard',
    status: 'todo',
    tags: ['phase1'],
    posX: 100,
    posY: 200,
    timelineOrder: null,
    startAt: null,
    endAt: null,
    splitFromCardId: null,
    mergedFromCardIds: null,
    replacedByCardIds: null,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  };
}

function makeEdge(id: string, sourceCardId: string, targetCardId: string, boardId = 'board-1'): Edge {
  return {
    id,
    boardId,
    sourceCardId,
    targetCardId,
    relationType: 'blocks',
    direction: 'directed',
    label: 'must finish first',
    styleVariant: 'solid',
    color: null,
    isConflicted: false,
    conflictReason: null,
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  };
}

function makeAttachment(id: string, cardId: string, boardId = 'board-1'): CardAttachment {
  return {
    id,
    cardId,
    boardId,
    kind: 'audio',
    localUri: 'media/note.m4a',
    remoteFileId: null,
    mimeType: 'audio/mp4',
    fileSize: 1024,
    sha256: null,
    width: null,
    height: null,
    thumbnailUri: null,
    caption: null,
    isCover: false,
    sortOrder: 0,
    durationMs: 4200,
    transcript: 'Spoken idea summary',
    syncStatus: 'local_only',
    createdAt: NOW,
    updatedAt: NOW,
    updatedByDeviceId: 'ariadeck-test',
    version: 1,
    deletedAt: null,
  };
}

describe.each([
  { name: 'InMemoryStorageAdapter', create: () => new InMemoryStorageAdapter() },
  { name: 'SqliteStorageAdapter', create: () => new SqliteStorageAdapter(':memory:') },
])('$name', ({ create }) => {
  let adapter: StorageAdapter;

  beforeEach(async () => {
    adapter = create();
    await adapter.initialize();
  });

  afterEach(async () => {
    await adapter.close();
  });

  it('persists and queries boards, cards, edges, and attachments', async () => {
    const board = makeBoard();
    await adapter.saveBoard(board);
    expect(await adapter.getBoard(board.id)).toEqual(board);
    expect(await adapter.listBoards()).toEqual([board]);

    const cardA = makeCard('card-a');
    const cardB = makeCard('card-b');
    await adapter.saveCard(cardA);
    await adapter.saveCard(cardB);
    expect(await adapter.listCardsByBoard(board.id)).toHaveLength(2);

    const edge = makeEdge('edge-1', 'card-a', 'card-b');
    await adapter.saveEdge(edge);
    expect(await adapter.listEdgesByBoard(board.id)).toEqual([edge]);

    const attachment = makeAttachment('att-1', 'card-a');
    await adapter.saveAttachment(attachment);
    expect(await adapter.listAttachmentsByCard('card-a')).toEqual([attachment]);
    expect(await adapter.listAttachmentsByBoard(board.id)).toEqual([attachment]);
  });

  it('filters soft-deleted records unless includeDeleted is true', async () => {
    const board = makeBoard();
    await adapter.saveBoard(board);

    const card = makeCard('card-1');
    await adapter.saveCard(card);
    await adapter.saveCard({ ...card, deletedAt: NOW, version: 2 });

    expect(await adapter.getCard('card-1')).toBeNull();
    expect(await adapter.listCardsByBoard(board.id)).toHaveLength(0);
    expect(await adapter.getCard('card-1', true)).not.toBeNull();
    expect(await adapter.listCardsByBoard(board.id, true)).toHaveLength(1);
  });

  it('rolls back changes when a transaction throws', async () => {
    const board = makeBoard();
    await adapter.saveBoard(board);

    await expect(
      adapter.runInTransaction(async () => {
        await adapter.saveCard(makeCard('card-rolled-back'));
        throw new Error('Simulated failure');
      })
    ).rejects.toThrow('Simulated failure');

    expect(await adapter.getCard('card-rolled-back')).toBeNull();
  });

  it('appends and marks sync_outbox entries as synced', async () => {
    const entry = await adapter.appendOutbox({
      entityType: 'card',
      entityId: 'card-1',
      boardId: 'board-1',
      operation: 'create',
      payloadJson: '{"id":"card-1"}',
      createdAt: NOW,
      syncedAt: null,
    });
    expect(entry.seq).toBeGreaterThan(0);

    const unsynced = await adapter.listUnsyncedOutbox('board-1');
    expect(unsynced).toHaveLength(1);

    await adapter.markOutboxSynced([entry.seq], NOW);
    expect(await adapter.listUnsyncedOutbox('board-1')).toHaveLength(0);
  });
});

describe('SqliteStorageAdapter external change observation', () => {
  let tempDir: string;
  let dbPath: string;
  let reader: SqliteStorageAdapter;
  let writer: SqliteStorageAdapter;

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'ariadeck-sqlite-watch-'));
    dbPath = join(tempDir, 'ariadeck.db');
    reader = new SqliteStorageAdapter(dbPath);
    writer = new SqliteStorageAdapter(dbPath);
    await reader.initialize();
    await writer.initialize();
  });

  afterEach(async () => {
    await writer.close();
    await reader.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('detects commits from another connection via data_version and distinguishes own vs external outbox rows', async () => {
    const initialVersion = reader.getDataVersion();
    expect(reader.getLatestOutboxSeq()).toBe(0);

    // Local write on reader does not increment reader's PRAGMA data_version
    const ownEntry = await reader.appendOutbox({
      entityType: 'board',
      entityId: 'board-local',
      boardId: 'board-local',
      operation: 'create',
      payloadJson: '{"id":"board-local","updatedByDeviceId":"ariadeck-http-client"}',
      createdAt: NOW,
      syncedAt: null,
    });
    expect(reader.getDataVersion()).toBe(initialVersion);
    expect(reader.isOwnOutboxSeq(ownEntry.seq)).toBe(true);

    // External write on a separate connection increments reader's PRAGMA data_version
    const externalEntry = await writer.appendOutbox({
      entityType: 'card',
      entityId: 'card-ext',
      boardId: 'board-local',
      operation: 'create',
      payloadJson: '{"id":"card-ext","updatedByDeviceId":"ariadeck-mcp-server"}',
      createdAt: NOW,
      syncedAt: null,
    });

    expect(reader.getDataVersion()).not.toBe(initialVersion);
    expect(reader.getLatestOutboxSeq()).toBe(externalEntry.seq);
    expect(reader.isOwnOutboxSeq(externalEntry.seq)).toBe(false);

    const sinceZero = reader.listOutboxSince(0);
    expect(sinceZero.map((e) => e.seq)).toEqual([ownEntry.seq, externalEntry.seq]);

    const sinceOwn = reader.listOutboxSince(ownEntry.seq);
    expect(sinceOwn).toHaveLength(1);
    expect(sinceOwn[0]?.entityId).toBe('card-ext');

    reader.pruneOwnOutboxSeqsUpTo(ownEntry.seq);
    expect(reader.isOwnOutboxSeq(ownEntry.seq)).toBe(false);
  });

  it('persists isPinned on cards and migrates legacy v3 SQLite tables cleanly', async () => {
    const dbPath = join(tempDir, 'migrate-pinned.db');
    // Seed a legacy v3 database without the is_pinned column
    const rawDb = new Database(dbPath);
    rawDb.exec(`
      CREATE TABLE boards (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        board_type TEXT NOT NULL DEFAULT 'flow', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        updated_by_device_id TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, deleted_at TEXT
      );
      CREATE TABLE cards (
        id TEXT PRIMARY KEY, board_id TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
        card_type TEXT NOT NULL DEFAULT 'idea', display_mode TEXT NOT NULL DEFAULT 'standard',
        status TEXT NOT NULL DEFAULT 'todo', tags_json TEXT NOT NULL DEFAULT '[]',
        pos_x REAL NOT NULL DEFAULT 0, pos_y REAL NOT NULL DEFAULT 0,
        timeline_order INTEGER, start_at TEXT, end_at TEXT,
        split_from_card_id TEXT, merged_from_card_ids_json TEXT, replaced_by_card_ids_json TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by_device_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1, deleted_at TEXT
      );
      INSERT INTO boards VALUES ('board-pin', 'Legacy', '', 'flow', '${NOW}', '${NOW}', 'dev', 1, NULL);
      INSERT INTO cards VALUES ('card-legacy', 'board-pin', 'Old Card', '', 'idea', 'standard', 'todo', '[]', 10, 20, NULL, NULL, NULL, NULL, NULL, NULL, '${NOW}', '${NOW}', 'dev', 1, NULL);
    `);
    rawDb.close();

    // Open with SqliteStorageAdapter: auto-migrates is_pinned column defaulting to false
    const migrated = new SqliteStorageAdapter(dbPath);
    await migrated.initialize();
    const legacyCard = await migrated.getCard('card-legacy');
    expect(legacyCard?.isPinned).toBe(false);

    // Pin and persist
    await migrated.saveCard({ ...legacyCard!, isPinned: true });
    await migrated.close();

    // Reopen and verify isPinned persisted as true
    const reopened = new SqliteStorageAdapter(dbPath);
    await reopened.initialize();
    const loaded = await reopened.getCard('card-legacy');
    expect(loaded?.isPinned).toBe(true);

    // Unpin and persist
    await reopened.saveCard({ ...loaded!, isPinned: false });
    expect((await reopened.getCard('card-legacy'))?.isPinned).toBe(false);
    await reopened.close();
  });
});
