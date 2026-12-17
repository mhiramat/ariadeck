# Ariadeck MCP Reference

Server metadata: `name: "ariadeck-mcp"`, `version: "0.1.0"`.
All MCP mutations automatically stamp `updatedByDeviceId = "ariadeck-mcp-server"` and broadcast real-time updates to connected Desktop UIs over `/api/events`.

## Resources (Read-Only)

| URI | MIME Type | Purpose |
| :--- | :--- | :--- |
| `ariadeck://project/list` | `application/json` | Active projects with `activeBoardCount` and `archivedBoardCount`. |
| `ariadeck://project/{project_id}/boards` | `application/json` | Active boards belonging to `{project_id}`. |
| `ariadeck://board/list` | `application/json` | Active boards (`id`, `projectId`, `projectName`, `title`, `description`, `boardType`, `isArchived`, `updatedAt`). |
| `ariadeck://board/{board_id}/graph` | `application/json` | Full board snapshot: `board`, `cards`, `edges`, and `attachments` (including `transcript`). |
| `ariadeck://board/{board_id}/summary` | `text/markdown` | Token-efficient Markdown summary of dependency edges, orphan cards, and conflicted edges. |

## Tools

### `list_projects`
List all active Ariadeck projects along with active/archived board counts and `defaultProjectId`.

### `create_project`
Create a new Ariadeck project for grouping boards.
- `name` (string, required)
- `description` (string, optional)
- `color` (string | null, optional, hex `#RGB` or `#RRGGBB`)

### `update_project`
Update an existing project's metadata.
- `projectId` (string, required)
- `name` (string, optional)
- `description` (string, optional)
- `color` (string | null, optional)
- `sortOrder` (integer, optional)

### `delete_project`
Soft-delete a non-default project and reassign all its boards to another project.
- `projectId` (string, required, cannot be `"default"`)
- `reassignToProjectId` (string, optional, default `"default"`)

### `export_project_json`
Export an entire project and its boards into the `ariadeck-project` v1 JSON bundle format.
- `projectId` (string, required)
- `includeArchived` (boolean, optional, default `false`)

### `import_project_json`
Validate and import an `ariadeck-project` v1 JSON bundle as a new project or merge into an existing project.
- `json` (string, required)
- `mode` (`"create" | "merge"`, optional)
- `targetProjectId` (string, optional, required when `mode: "merge"`)
- `nameOverride` (string, optional, used when `mode: "create"`)

### `list_boards`
List boards with optional project, archive, boardType, search query, and sorting options.
- `projectId` (string, optional)
- `allProjects` (boolean, optional)
- `includeArchived` (boolean, optional, default `false`)
- `boardType` (`"flow" | "flat"`, optional)
- `query` (string, optional)
- `sortBy` (`"updatedAt" | "createdAt" | "title"`, optional)
- `sortOrder` (`"asc" | "desc"`, optional)

### `create_board`
Create a new Ariadeck board.
- `title` (string, required)
- `description` (string, optional)
- `boardType` (`"flow" | "flat"`, optional, default `"flow"`)
- `projectId` (string, optional)

### `update_board`
Update title, description, project assignment, or archive state of an existing Ariadeck board.
- `boardId` (string, required)
- `title` (string, optional)
- `description` (string, optional)
- `projectId` (string, optional)
- `isArchived` (boolean, optional)

### `move_board`
Move an existing board to another project.
- `boardId` (string, required)
- `projectId` (string, required)

### `duplicate_board`
Duplicate a board along with its cards, edges, and attachment references.
- `boardId` (string, required)
- `title` (string, optional)
- `projectId` (string, optional)

### `archive_board`
Archive or restore an existing board.
- `boardId` (string, required)
- `archived` (boolean, optional, default `true`)

### `delete_board`
Soft-delete an Ariadeck board.
- `boardId` (string, required)

### `create_card`
Create a new card on an Ariadeck board.
- `boardId` (string, required)
- `title` (string, required)
- `content` (string, optional): GFM Markdown body
- `cardType` (`"task" | "idea" | "plot_event" | "note"`, optional, default `"idea"`)
- `tags` (`string[]`, optional)

### `update_card`
Update properties of an existing card.
- `cardId` (string, required)
- `title` (string, optional)
- `content` (string, optional)
- `status` (`"todo" | "in_progress" | "done" | "archived"`, optional)
- `tags` (`string[]`, optional)
- `displayMode` (`"standard" | "image_cover" | "image_only"`, optional)

### `delete_card`
Soft-delete a card and cascade soft-deletion to its incident edges and attachments.
- `cardId` (string, required)

### `connect_cards`
Create a directed edge `sourceCardId -> targetCardId`.
- `boardId` (string, required)
- `sourceCardId` (string, required): Prerequisite / cause card ID
- `targetCardId` (string, required): Dependent / effect card ID
- `relationType` (`"blocks" | "causes" | "relates_to"`, optional, default `"blocks"`)

### `disconnect_cards`
Soft-delete a dependency edge.
- `edgeId` (string, required)

### `split_card`
Atomically split one card into 2+ child cards, re-routing edges and recording lineage.
- `targetCardId` (string, required)
- `subCards` (array, min 2, required): `[{ title, content, cardType? }]`
- `linkMode` (`"sequential" | "parallel"`, optional, default `"sequential"`)

### `merge_cards`
Atomically merge 2+ cards on the same board into one consolidated card, deduplicating external edges.
- `targetCardIds` (`string[]`, min 2, required)
- `mergedTitle` (string, required)
- `mergedContent` (string, required)
- `cardType` (`"task" | "idea" | "plot_event" | "note"`, optional)

### `insert_intermediate_card`
Replace an existing edge `sourceCardId -> targetCardId` with `sourceCardId -> newCard -> targetCardId`.
- `sourceCardId` (string, required)
- `targetCardId` (string, required)
- `title` (string, required)
- `content` (string, optional)

### `compute_timeline_layout`
Run Kahn's topological sort with longest-path layering and persist `timelineOrder` on every active card.
- `boardId` (string, required)

### `export_board_markdown`
Export an Ariadeck board into a single timeline-ordered Markdown document (`ariadeck-{board_slug}.md`) with YAML frontmatter, dependency links, and optional Mermaid overview.
- `boardId` (string, required)
- `includeTranscripts` (boolean, optional, default `true`)
- `includeMermaid` (boolean, optional, default `false`)

### `export_board_json`
Export an Ariadeck board into the lossless versioned `ariadeck-board` v1 JSON format (`ariadeck-{board_slug}.json`).
- `boardId` (string, required)

### `export_board_mermaid`
Export a board as a Mermaid flowchart (`.mmd`) diagram for both `flow` and `flat` boards.
- `boardId` (string, required)
- `direction` (`"LR" | "TD"`, optional, default `"LR"`)
- `groupByStep` (boolean, optional, default `false`)
- `includeStyles` (boolean, optional, default `true`)
- `includeStatus` (boolean, optional, default `false`)

### `export_board_graphviz`
Export a board as a Graphviz DOT (`.dot`) digraph compatible with `dot`, `neato`, and `fdp`.
- `boardId` (string, required)
- `rankdir` (`"LR" | "TB"`, optional, default `"LR"`)
- `theme` (`"light" | "dark"`, optional, default `"light"`)
- `groupByStep` (boolean, optional, default `false`)
- `preservePositions` (boolean, optional, default `false`)
- `includeMetadata` (boolean, optional, default `true`)

### `export_board_svg`
Render a board into a standalone, self-contained SVG (`.svg`) snapshot (spatial `graph` or flow `timeline` view, dark/light theme, optional embedded cover images).
- `boardId` (string, required)
- `view` (`"graph" | "timeline"`, optional, default `"graph"`)
- `theme` (`"dark" | "light"`, optional, default `"dark"`)
- `includeHeader` (boolean, optional, default `true`)
- `includeContent` (boolean, optional, default `true`)
- `includeTags` (boolean, optional, default `true`)
- `includeEdgeLabels` (boolean, optional, default `true`)
- `includeBackgroundGrid` (boolean, optional, default `true`)
- `embedImages` (boolean, optional, default `true`)

### `export_board_png`
Render a board into a HiDPI PNG (`.png`) snapshot image and return it as an MCP `image` block alongside filename and dimension metadata.
- `boardId` (string, required)
- `view` (`"graph" | "timeline"`, optional, default `"graph"`)
- `theme` (`"dark" | "light"`, optional, default `"dark"`)
- `scale` (number `1`–`3`, optional, default `2`)
- `includeHeader` (boolean, optional, default `true`)
- `includeContent` (boolean, optional, default `true`)
- `includeTags` (boolean, optional, default `true`)
- `includeEdgeLabels` (boolean, optional, default `true`)
- `includeBackgroundGrid` (boolean, optional, default `true`)
- `embedImages` (boolean, optional, default `true`)

### `import_board_json`
Strictly validate and import an `ariadeck-board` v1 JSON document as a new board with freshly remapped UUIDs.
- `json` (string, required)
- `titleOverride` (string, optional)
- `projectId` (string, optional)

### `import_board_mermaid`
Parse a Mermaid `flowchart` / `graph` diagram (or Markdown with fenced ```` ```mermaid ```` blocks) and import it as a new board or append its cards and edges to an existing board with automatic layout and cycle-to-`jump_back` conversion.
- `mermaid` (string, required)
- `title` (string, optional)
- `description` (string, optional)
- `projectId` (string, optional)
- `boardType` (`"auto" | "flow" | "flat"`, optional, default `"auto"`)
- `targetBoardId` (string, optional — appends below existing cards on that board when set)
- `defaultCardType` (`"task" | "idea" | "plot_event" | "note"`, optional, default `"idea"`)
- `blockIndex` (integer `>= 0`, optional — selects which flowchart block to import when Markdown has multiple)

### `update_edge`
Update `relationType`, `direction`, `label`, `styleVariant`, or `color` on an existing edge with full board-type and DAG validation.
- `edgeId` (string, required)
- `relationType` (`blocks` | `causes` | `relates_to` | `jump_back` | `custom`, optional)
- `direction` (`directed` | `bidirectional` | `undirected`, optional)
- `label` (string | null, optional)
- `styleVariant` (`solid` | `dashed` | `dotted`, optional)
- `color` (string | null, optional)

### `compute_timeline`
Compute topological timeline ranks, contradiction violations, `jump_back` return edges, and forward-pointing `jump_back` warnings for a `flow` board.
- `boardId` (string, required)
- `applyToCards` (boolean, optional, default `true`)

### `convert_board_type`
Analyze (`dryRun: true`) or convert a board between `flow` and `flat` modes (`strategy: "abort" | "demote_incompatible"`).
- `boardId` (string, required)
- `targetType` (`flow` | `flat`, required)
- `dryRun` (boolean, optional)
- `strategy` (`abort` | `demote_incompatible`, optional, default `abort`)

### `attach_image_to_card`
Attach a JPEG or PNG image to an existing card from a Base64 payload or an allowed local file path, automatically computing SHA-256 and generating a WebP thumbnail.
- `cardId` (string, required)
- `source` (`{ type: "base64", data, mimeType }` | `{ type: "file_path", path }`, required; `file_path` requires `ARIADECK_ALLOWED_MEDIA_DIRS`)
- `caption` (string, optional)
- `setAsCover` (boolean, optional, default `true`)
- `displayMode` (`"standard" | "image_cover" | "image_only"`, optional)

### `create_image_card`
Atomically create a new card and attach a JPEG or PNG cover image in one operation.
- `boardId` (string, required)
- `title` (string, required)
- `source` (`{ type: "base64", data, mimeType }` | `{ type: "file_path", path }`, required)
- `content` (string, optional)
- `caption` (string, optional)
- `cardType` (`"task" | "idea" | "plot_event" | "note"`, optional)
- `tags` (`string[]`, optional)
- `displayMode` (`"standard" | "image_cover" | "image_only"`, optional, default `"image_cover"`)
- `posX` (number, optional)
- `posY` (number, optional)

### `remove_card_attachment`
Soft-delete an attachment from a card, auto-promoting the next cover image or resetting `displayMode` to `"standard"` when no images remain.
- `attachmentId` (string, required)

### `set_cover_image`
Mark a specific active image attachment as the cover image of its card.
- `cardId` (string, required)
- `attachmentId` (string, required)

### `update_card_attachment`
Update editable metadata (caption or cover flag) on an existing attachment.
- `attachmentId` (string, required)
- `caption` (string | null, optional)
- `isCover` (boolean, optional)

## Prompts

- `analyze_and_split_complex_cards(board_id)`
- `find_and_merge_duplicates(board_id)`
- `check_plot_or_task_gaps(board_id)`

## Domain Error Codes

| Code | Meaning & Recovery |
| :--- | :--- |
| `CYCLIC_DEPENDENCY` | Edge or merge would introduce a cycle among `blocks`/`causes` edges. Re-check direction, use `relates_to`, or remove a conflicting edge first. |
| `NOT_FOUND` | Referenced board, card, or edge does not exist or was soft-deleted. Re-read `ariadeck://board/{board_id}/graph` to refresh IDs. |
| `VALIDATION_ERROR` | Missing required field, empty title, fewer than 2 cards for split/merge, or cross-board merge attempt. Fix arguments and retry. |
