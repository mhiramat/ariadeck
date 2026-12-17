/**
 * Idempotent SQLite DDL statements matching DESIGN_SPEC.md, DESIGN_PHASE2.md,
 * DESIGN_PHASE3.md, and DESIGN_PROJECTS.md (schema v5).
 */
export const SCHEMA_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    color TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS boards (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL DEFAULT 'default',
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    board_type TEXT NOT NULL DEFAULT 'flow' CHECK (board_type IN ('flow', 'flat')),
    is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    card_type TEXT NOT NULL DEFAULT 'idea',
    display_mode TEXT NOT NULL DEFAULT 'standard'
      CHECK (display_mode IN ('standard', 'image_cover', 'image_only')),
    status TEXT NOT NULL DEFAULT 'todo',
    tags_json TEXT NOT NULL DEFAULT '[]',
    pos_x REAL NOT NULL DEFAULT 0,
    pos_y REAL NOT NULL DEFAULT 0,
    is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
    timeline_order INTEGER,
    start_at TEXT,
    end_at TEXT,
    split_from_card_id TEXT,
    merged_from_card_ids_json TEXT,
    replaced_by_card_ids_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    FOREIGN KEY (board_id) REFERENCES boards(id)
  )`,
  `CREATE TABLE IF NOT EXISTS edges (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL,
    source_card_id TEXT NOT NULL,
    target_card_id TEXT NOT NULL,
    relation_type TEXT NOT NULL DEFAULT 'blocks'
      CHECK (relation_type IN ('blocks', 'causes', 'relates_to', 'jump_back', 'custom')),
    direction TEXT NOT NULL DEFAULT 'directed'
      CHECK (direction IN ('directed', 'bidirectional', 'undirected')),
    label TEXT,
    style_variant TEXT NOT NULL DEFAULT 'solid'
      CHECK (style_variant IN ('solid', 'dashed', 'dotted')),
    color TEXT,
    is_conflicted INTEGER NOT NULL DEFAULT 0,
    conflict_reason TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    FOREIGN KEY (board_id) REFERENCES boards(id),
    FOREIGN KEY (source_card_id) REFERENCES cards(id),
    FOREIGN KEY (target_card_id) REFERENCES cards(id)
  )`,
  `CREATE TABLE IF NOT EXISTS card_attachments (
    id TEXT PRIMARY KEY,
    card_id TEXT NOT NULL,
    board_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    local_uri TEXT NOT NULL,
    remote_file_id TEXT,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL DEFAULT 0,
    sha256 TEXT,
    width INTEGER,
    height INTEGER,
    thumbnail_uri TEXT,
    caption TEXT,
    is_cover INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER,
    transcript TEXT,
    sync_status TEXT NOT NULL DEFAULT 'local_only',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by_device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    FOREIGN KEY (card_id) REFERENCES cards(id),
    FOREIGN KEY (board_id) REFERENCES boards(id)
  )`,
  `CREATE TABLE IF NOT EXISTS sync_outbox (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    board_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    synced_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS conflicts (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    conflict_type TEXT NOT NULL,
    local_snapshot_json TEXT NOT NULL,
    remote_snapshot_json TEXT NOT NULL,
    resolved_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cards_board_id ON cards(board_id)`,
  `CREATE INDEX IF NOT EXISTS idx_edges_board_id ON edges(board_id)`,
  `CREATE INDEX IF NOT EXISTS idx_attachments_card_id ON card_attachments(card_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sync_outbox_unsynced ON sync_outbox(board_id, synced_at)`,
];

/**
 * Post-migration v2 edge indexes (created after v1 -> v2 column migration runs).
 */
export const SCHEMA_V2_INDEX_STATEMENTS: readonly string[] = [
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_edges_active_unique
    ON edges (board_id, source_card_id, target_card_id, relation_type, direction)
    WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS idx_edges_board_active
    ON edges (board_id)
    WHERE deleted_at IS NULL`,
];

/**
 * Post-migration v3 attachment indexes (created after v2 -> v3 column migration runs).
 */
export const SCHEMA_V3_INDEX_STATEMENTS: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS idx_card_attachments_card_active
    ON card_attachments (card_id, sort_order)
    WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS idx_card_attachments_sha256
    ON card_attachments (sha256)`,
];

/**
 * Post-migration v5 board project/archive indexes (created after v4 -> v5 column migration runs).
 */
export const SCHEMA_V5_INDEX_STATEMENTS: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS idx_boards_project_active
    ON boards (project_id, is_archived)
    WHERE deleted_at IS NULL`,
];
