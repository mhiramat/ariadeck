# Ariadeck Projects & Board Maintenance Specification (`DESIGN_PROJECTS.md`)

This document specifies how **Ariadeck** organizes boards into per-project sets (`Project`), provides board maintenance workflows (search, filtering, sorting, moving, duplicating, archiving, and confirmation-guarded deletion), and supports portable project-level JSON export/import (`ariadeck-project` v1) across `@ariadeck/core`, `@ariadeck/mcp-server`, `@ariadeck/desktop`, and `@ariadeck/android`.

---

## 1. Domain Model & Invariants

### 1.1 `Project` Entity
`Project` extends `SyncMetadata` (`createdAt`, `updatedAt`, `updatedByDeviceId`, `version`, `deletedAt`):

| Field | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `id` | `string` | UUID v4 (`"default"` for built-in) | Primary identifier. |
| `name` | `string` | — | Non-empty trimmed display name. |
| `description` | `string` | `""` | Optional project summary. |
| `color` | `string \| null` | `null` | Optional `#RGB` or `#RRGGBB` color swatch. |
| `sortOrder` | `number` | `0` | Display ordering weight (`"default"` always appears first). |

Constants exported by `@ariadeck/core`:
- `DEFAULT_PROJECT_ID = 'default'`
- `DEFAULT_PROJECT_NAME = 'Default'`
- `PROJECT_COLOR_PRESETS`

### 1.2 `Board` Extensions
`Board` gains two fields:
- `projectId?: string` — Normalized to `'default'` when absent or blank in storage/service calls. Every board always belongs to a valid project.
- `isArchived?: boolean` — Soft-hides inactive boards from default selectors while keeping cards, edges, and attachments intact for restoration or archive export.

### 1.3 Default Project & Deletion Safety
- The `'default'` project is automatically seeded on storage initialization (`SqliteStorageAdapter`, `InMemoryStorageAdapter`, `LocalStorageAdapter`) and cannot be deleted (`ValidationError`).
- Deleting a non-default project via `BoardGraphService.deleteProject(projectId, { reassignToProjectId })` executes in a single transaction:
  1. Validates `reassignToProjectId` (defaults to `'default'`) exists and differs from `projectId`.
  2. Reassigns all active and archived boards in `projectId` to `reassignToProjectId`, incrementing each board's `version` and recording `sync_outbox` entries.
  3. Soft-deletes the project (`deletedAt`) and emits `board:updated` + `project:deleted` events.

---

## 2. SQLite Schema v5 Migration

`SqliteStorageAdapter.migrateSchemaV4ToV5()` upgrades existing databases idempotently:
1. Creates the `projects` table (if absent) and inserts `'default'` via `INSERT OR IGNORE`.
2. Inspects `PRAGMA table_info(boards)` and adds `project_id TEXT NOT NULL DEFAULT 'default'` and `is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1))` if missing.
3. Backfills any NULL/empty `project_id` rows to `'default'`.
4. Creates `idx_boards_project_active ON boards (project_id, is_archived) WHERE deleted_at IS NULL`.

---

## 3. Board Maintenance Operations

`BoardGraphService` provides:
- **`listBoards(options?)`**: Filter by `projectId`, `includeArchived` (default `false`), `boardType` (`'flow' | 'flat'`), and case-insensitive `query` (title + description), sorted by `updatedAt | createdAt | title` in `asc | desc` order.
- **`moveBoardToProject(boardId, targetProjectId)`**: Validates destination project and updates `board.projectId`.
- **`archiveBoard(boardId, archived)`**: Sets `board.isArchived`.
- **`duplicateBoard(boardId, { title?, projectId? })`**: Atomically clones active cards (preserving layout coordinates, `isPinned`, `displayMode`, tags, status, and timeline metadata while clearing split/merge lineage), edges, and CAS attachment references with fresh UUIDs (`isArchived: false`, default title `"<Title> (Copy)"`).
- **`deleteBoard(boardId)`**: Soft-deletes the board; Desktop and Android UIs require explicit confirmation before invoking deletion.

---

## 4. Project-Level JSON Export & Import (`ariadeck-project` v1)

To share an entire project's board set via external Git repositories or move workspaces across hosts:
- `BoardGraphService.exportProjectToJson(projectId, { includeArchived? })` serializes the project metadata and an ordered array of embedded `ariadeck-board` v1 payloads (`ariadeck-project-{slug}.json`). By default, archived boards are excluded (`includeArchived: false`).
- `BoardGraphService.importProjectFromJson(input, options?)` validates the entire bundle (including per-board schema, referential integrity, and Flow DAG acyclicity) before writing inside a single transaction:
  - **`mode: 'create'` (default)**: Creates a new project (with optional `nameOverride`, `descriptionOverride`, `colorOverride`) and imports all boards with freshly remapped UUIDs.
  - **`mode: 'merge'`**: Imports all boards into an existing `targetProjectId`.
- Full JSON schema details are specified in [`BOARD_JSON_FORMAT.md`](BOARD_JSON_FORMAT.md).

---

## 5. REST, SSE, MCP, Desktop, and Android Integration

- **REST (`@ariadeck/mcp-server`)**:
  - `GET /api/projects` (includes `boardCounts[projectId] = { active, archived }`), `POST /api/projects`, `PATCH /api/projects/:id`, `DELETE /api/projects/:id`
  - `GET /api/projects/:id/export/json`, `POST /api/projects/import/json`
  - `GET /api/boards` query filters (`projectId`, `includeArchived`, `boardType`, `q`, `sortBy`, `sortOrder`), `POST /api/boards/:id/duplicate`
- **SSE & External Watcher**: `sync_outbox` rows with `entityType = 'project'` coalesce into `project:created` / `project:updated` / `project:deleted` `GraphEvent`s so multi-process stdio MCP mutations refresh open UIs in real time.
- **MCP**: `ariadeck://project/list`, `ariadeck://project/{project_id}/boards`, project/maintenance tools, and `--project` / `ARIADECK_PROJECT` workspace scoping (see [`DESIGN_MCP.md`](DESIGN_MCP.md)).
- **Desktop & Android**: Both UIs provide project switchers (persisted across reloads on Desktop), filtered board selectors, search/archive/duplicate/move/delete-confirmation controls, and project JSON export/import workflows.
