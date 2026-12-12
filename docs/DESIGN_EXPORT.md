# Ariadeck Board Export & Snapshot Specification (DESIGN_EXPORT.md)

This document specifies Ariadeck's multi-format board export and visual snapshot pipeline spanning `@ariadeck/core`, `@ariadeck/mcp-server`, and `@ariadeck/desktop`.

## 1. Export Formats Overview

All exported files follow the deterministic ASCII-safe naming convention `ariadeck-{board_slug}.{ext}` implemented in `packages/core/src/export/filename.ts`.

| Format | Extension | Engine / Subpath | Primary Use Cases |
| :--- | :--- | :--- | :--- |
| **Markdown** | `.md` | `@ariadeck/core` (`renderBoardGraphToMarkdown`) | Timeline-ordered documentation, optional embedded Mermaid diagram, attachment transcripts |
| **Mermaid** | `.mmd` | `@ariadeck/core` (`renderBoardGraphToMermaid`) | GitHub / Notion / Obsidian / wiki flowcharts and relationship maps |
| **Graphviz DOT** | `.dot` | `@ariadeck/core` (`renderBoardGraphToDot`) | Publication-grade layout via `dot`, `fdp`, or position-preserving `neato -n` |
| **SVG Snapshot** | `.svg` | `@ariadeck/core` (`renderBoardGraphToSvg`) | Crisp, standalone vector snapshots (no `<foreignObject>`), editable in Figma / Inkscape |
| **PNG Snapshot** | `.png` | `@ariadeck/core/export-node` (`renderBoardGraphToPng`) | HiDPI (`1x`–`3x`) rasterized snapshots via `sharp`, headless REST & MCP image blocks |

Lossless backup and restore remain separate under **Save...** / **Load...** using the versioned `ariadeck-board` v1 JSON schema (see [`BOARD_JSON_FORMAT.md`](BOARD_JSON_FORMAT.md)).

---

## 2. Mermaid Export (`mermaidExport.ts`)

- Emits `flowchart LR` (or `TD`) with deterministic node identifiers (`c1`, `c2`, ...) avoiding reserved Mermaid keywords.
- Escapes HTML/Mermaid control characters (`&`, `"`, `<`, `>`, newlines).
- Maps edge directions and styles cleanly:
  - `directed`: `-->` (solid) / `-.->` (dashed/dotted/`relates_to`/`jump_back`)
  - `bidirectional`: `<-->` (solid) / `<-.->` (dashed/dotted)
  - `undirected`: `---` (solid) / `-.-` (dashed/dotted)
- **Options (`MermaidExportOptions`)**:
  - `direction?: 'LR' | 'TD'` (default `'LR'`)
  - `groupByStep?: boolean` (flow boards: wrap cards in `subgraph step_N["Step N"]`; default `false`)
  - `includeStyles?: boolean` (emit `classDef` per card type and `linkStyle` colors; default `true`)
  - `includeStatus?: boolean` (append `[status]` inside node labels; default `false`)

Markdown export also accepts `includeMermaid?: boolean` (default `false`) to embed a fenced `mermaid` overview block beneath the board header.

### 2.1 Mermaid Import (`mermaidImport.ts`)

Ariadeck also provides a zero-dependency Mermaid `flowchart` / `graph` parser (`parseMermaidFlowchart`) and board importer (`BoardGraphService.importBoardFromMermaid`) supporting both standalone `.mmd` diagrams and Markdown documents with fenced ```` ```mermaid ```` code blocks:

- **Input Extraction**: Automatically extracts fenced `mermaid` blocks (selecting the first `flowchart` / `graph` block by default and emitting a warning when multiple blocks are present, or honoring `blockIndex`).
- **Round-Trip & General Mapping**:
  - Restores board title and `boardType` hints from `%% Ariadeck board: <title> (<flow|flat>)` comments when present; otherwise `boardType: 'auto'` chooses `flat` if undirected/bidirectional edges exist and `flow` otherwise.
  - Splits multiline node labels (`<br/>` / `\n`) into `title` (first line) and `content` (remaining lines), restoring `[todo]` / `[in_progress]` / `[done]` / `[archived]` status footers and `card_task` / `card_idea` / `card_plot_event` / `card_note` class assignments (falling back to `defaultCardType`, default `'idea'`).
  - Maps `subgraph` titles to card `tags`, while restoring Ariadeck `step_N["Step N"]` subgraphs to `timelineOrder`.
  - Converts cyclic edges and self-loops on `flow` boards into `jump_back` edges with warnings (and normalizes incompatible edge directions/types across `flow` / `flat` boards).
  - Computes non-overlapping layered coordinates honoring `LR`, `RL`, `TD`/`TB`, and `BT` orientations.
- **Create & Append Modes**: Creates a new board by default, or appends imported cards and edges below existing cards when `targetBoardId` is provided.
- **Best-Effort Policy**: Skips unsupported directives (`%%{init:...}%%`, `style`, `click`, etc.) and unrecognized statements with warnings; raises `ValidationError` only when no valid flowchart header or nodes are found.

---

## 3. Graphviz DOT Export (`graphvizExport.ts`)

- Emits a `digraph` for both `flow` and `flat` boards so mixed `directed` (`dir=forward`), `bidirectional` (`dir=both`), and `undirected` (`dir=none`) edges coexist cleanly.
- Marks `jump_back` and `relates_to` edges on `flow` boards with `constraint=false` so hierarchical `dot` ranking is not distorted by return arcs or cross-links.
- **Options (`GraphvizExportOptions`)**:
  - `rankdir?: 'LR' | 'TB'` (default `'LR'`)
  - `theme?: 'light' | 'dark'` (default `'light'`)
  - `groupByStep?: boolean` (flow boards: emit `subgraph cluster_step_N`; disabled when `preservePositions` is `true`)
  - `preservePositions?: boolean` (emit `layout=neato` and pinned `pos="x,y!"` inch coordinates for `neato -n`; default `false`)
  - `includeMetadata?: boolean` (include `[cardType | status]` and `#tags` lines; default `true`)

---

## 4. Standalone SVG & PNG Snapshots (`svgExport.ts`, `pngExportNode.ts`)

### 4.1 Pure Deterministic SVG Renderer (`@ariadeck/core`)

- Uses standard SVG primitives (`<rect>`, `<path>`, `<text>`, `<image>`, `<clipPath>`, `<marker>`, `<pattern>`) without `<foreignObject>` for full portability across browsers, GitHub, Inkscape, Figma, and `librsvg`.
- Shares `resolveEdgeHandles` and cubic Bezier / `jump_back` arc math via `packages/core/src/layout/edgeRouting.ts` so exported snapshots match `@ariadeck/desktop`'s interactive GraphCanvas routing.
- **Options (`SvgExportOptions`)**:
  - `view?: 'graph' | 'timeline'` (default `'graph'`; `timeline` applies to `flow` boards)
  - `theme?: 'dark' | 'light'` (default `'dark'`)
  - `padding?: number` (default `48`)
  - `includeHeader?: boolean` (default `true`)
  - `includeContent?: boolean` (default `true`)
  - `includeTags?: boolean` (default `true`)
  - `includeEdgeLabels?: boolean` (default `true`)
  - `includeBackgroundGrid?: boolean` (default `true`)
  - `imageDataUris?: Record<string, string>` (Base64 PNG/JPEG data URIs keyed by `attachmentId` for `image_cover` / `image_only` cards)

### 4.2 Node PNG Rasterizer (`@ariadeck/core/export-node`)

- Kept in a dedicated Node-only subpath export (`@ariadeck/core/export-node`) so browser bundles (`@ariadeck/desktop`, `@ariadeck/android`) never pull in native `sharp` binaries.
- `collectBoardCoverImageDataUris(graph, mediaStorage)` reads CAS originals and encodes compact JPEG/PNG data URIs (max 512px) compatible with `librsvg`.
- `renderBoardGraphToPng(graph, options)` rasterizes the SVG via `sharp` at `density = 72 * scale` (`scale` 1–3, default `2`), clamping dimensions safely to `8192px` max edge.

---

## 5. REST API & MCP Integration (`@ariadeck/mcp-server`)

### REST Endpoints

All endpoints return JSON by default for UI previews, or raw file downloads with `Content-Disposition: attachment` when `?raw=true` is passed:

- `GET /api/boards/:id/export/markdown?includeTranscripts&includeMermaid&raw`
- `GET /api/boards/:id/export/mermaid?direction&groupByStep&includeStyles&includeStatus&raw`
- `GET /api/boards/:id/export/dot?rankdir&theme&groupByStep&preservePositions&includeMetadata&raw`
- `GET /api/boards/:id/export/svg?view&theme&includeHeader&includeContent&includeTags&includeEdgeLabels&includeBackgroundGrid&embedImages&raw`
- `GET /api/boards/:id/export/png?view&theme&scale&includeHeader&includeContent&includeTags&includeEdgeLabels&includeBackgroundGrid&embedImages&raw`
- `POST /api/boards/import/mermaid` (import Mermaid/Markdown text as a new board; accepts `mermaid`, `title?`, `description?`, `boardType?`, `defaultCardType?`, `blockIndex?`)
- `POST /api/boards/:id/import/mermaid` (append parsed Mermaid/Markdown cards and edges below existing cards on board `:id`; accepts `mermaid`, `defaultCardType?`, `blockIndex?`)

### MCP Tools

- `export_board_markdown`
- `export_board_mermaid`
- `export_board_graphviz`
- `export_board_svg`
- `export_board_png` (returns an MCP `image` content block with `mimeType: "image/png"` plus JSON filename/dimension metadata)
- `import_board_mermaid` (imports Mermaid `flowchart`/`graph` or fenced Markdown blocks into a new board or an existing `targetBoardId`)

---

## 6. Desktop UI (`@ariadeck/desktop`)

The **Ariadeck** top-left brand menu separates lossless board persistence from publishing/diagram export and diagram import:

- **Save...** / **Load...**: Save or restore boards as lossless `ariadeck-board` v1 JSON files.
- **Import Mermaid...**: Opens `ImportMermaidModal`, supporting text pasting and `.mmd` / `.md` file upload or drag-and-drop, multi-block selection, new-board vs. append-to-current destination, `boardType` / `defaultCardType` options, and real-time client-side parse preview with warnings.
- **Export...**: Opens `ExportBoardModal`, unifying **Markdown**, **Mermaid**, **Graphviz**, **SVG**, and **PNG** exports with per-format options, live preview, clipboard copy, and one-click download.
