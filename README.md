# Ariadeck

**Ariadeck** is a spatial and temporal organization tool for tasks, ideas, and story plots. Organize thoughts as cards on a modeless dependency graph (DAG), edit them seamlessly, and collaborate in real time with AI agents through a native Model Context Protocol (MCP) server.

## Screenshots

The examples below are rendered from the importable sample board [`docs/samples/ariadeck-roadmap.json`](docs/samples/ariadeck-roadmap.json) (try **Ariadeck menu -> Load...** in the Desktop UI).

### Graph View

Modeless dependency canvas with strong ordering links (`blocks` / `causes` via horizontal handles), weak associations (`relates_to` via top/bottom dashed handles), Bezier-aware **Auto-Layout**, and a viewport-highlighted MiniMap.

![Ariadeck Graph View Sample](docs/images/sample-graph.png)

### Timeline View

Horizontal topological sequence automatically grouped by dependency depth (`Step 0`–`Step 4`), with prerequisite/dependent counts, drag-and-drop reordering, and real-time dependency violation checks.

![Ariadeck Timeline View Sample](docs/images/sample-timeline.png)

### Flat Board View (Relationship Map)

Non-temporal relationship canvas (`boardType: "flat"`) supporting cycles, directed (`→`), bidirectional (`↔`), and undirected (`—`) edges, custom line styles and colors, and force-directed **Auto-Arrange** — rendered from [`docs/samples/ariadeck-architecture-flat.json`](docs/samples/ariadeck-architecture-flat.json).

![Ariadeck Flat Board Sample](docs/images/sample-flat-board.png)

## Architecture

Ariadeck is organized as a TypeScript `pnpm` monorepo:

- `packages/core` (`@ariadeck/core`): Platform-agnostic domain models, SQLite/in-memory `StorageAdapter` backends (`@ariadeck/core/sqlite`), `BoardGraphService` with DFS-based DAG cycle validation, atomic `splitCard` / `mergeCards` / `insertIntermediateCard` transformations, Kahn's topological sort (`computeTimelineLayout`) with longest-path layering and violation detection, multi-format board exporters (Markdown, Mermaid `.mmd`, Graphviz `.dot`, standalone SVG `.svg`, and Node-side `sharp` HiDPI PNG snapshots via `@ariadeck/core/export-node`), Mermaid `flowchart`/`graph` importer (including Markdown fenced block extraction), Google Drive sync (`GoogleDriveSyncAdapter` + 5-rule `BoardSyncEngine`), sync outbox logging, and `GraphEventBus`.
- `packages/mcp-server` (`@ariadeck/mcp-server`, CLI: `ariadeck-mcp`): Model Context Protocol server exposing read-only board resources, graph mutation/timeline/import/export tools (including Mermaid import and visual SVG/PNG snapshots), reusable AI workflow prompts, and a local REST + Server-Sent Events (SSE) bridge with optional Google Drive sync and conflict resolution endpoints.
- `apps/desktop` (`@ariadeck/desktop`): Modeless React + Vite + Tailwind CSS + `@xyflow/react` desktop graph canvas, interactive horizontal Timeline view, non-modal Board List sidebar with inline renaming, GFM Markdown rendering, **Save...** / **Load...** JSON backup controls, **Import Mermaid...** modal with `.mmd`/`.md` upload and live parse preview, unified **Export...** modal (Markdown, Mermaid, Graphviz DOT, SVG, PNG with live preview), Conflict Resolver modal, and live SSE synchronization.
- `apps/android` (`@ariadeck/android`): Mode-separated, touch-optimized Capacitor mobile UI (`ListModeView`, `CardEditorView` with camera/gallery photo capture and voice memo recording with searchable transcripts, touch-safe `RelationMapView` with Pan/Connect toggle, and vertical `MobileTimelineView`).

For detailed architecture and specifications, see the documents in `docs/`:

- [Overall Design](docs/DESIGN.md)
- [Shared Core & Schema Specification](docs/DESIGN_SPEC.md)
- [Projects & Board Maintenance Specification](docs/DESIGN_PROJECTS.md)
- [MCP Server Specification](docs/DESIGN_MCP.md)
- [Board JSON Import/Export Format Specification](docs/BOARD_JSON_FORMAT.md)
- [Board Export & Snapshot Specification (Markdown, Mermaid, Graphviz, SVG, PNG)](docs/DESIGN_EXPORT.md)
- [Phase 1 Implementation Guide](docs/IMPLEMENTATION_GUIDE_PHASE1.md)
- [Phase 2 Design Specification (Timeline, Jump-Back Loops & Flat Boards)](docs/DESIGN_PHASE2.md)
- [Phase 3 Design Specification (JPEG/PNG Image Cards & Media Storage)](docs/DESIGN_PHASE3.md)
- [Linux Desktop App Launcher & Daemon Specification](docs/DESIGN_LAUNCHER.md)

## Prerequisites

- **Node.js** `>= 20.0.0`
- **pnpm** `9.x` (managed automatically via `corepack enable`)

## Installation

Clone the repository and install workspace dependencies:

```bash
git clone <repository-url>
cd ariadeck
corepack enable
pnpm install
pnpm build
```

## Usage

### 1. Launch Ariadeck with the `ariadeck` Command

Use the bundled `scripts/ariadeck` launcher to build (if needed), start a single local server hosting both the Desktop UI and the HTTP/SSE/MCP backend on `http://127.0.0.1:3456`, and open your browser with one-click authentication:

```bash
./scripts/ariadeck
```

Install `ariadeck` into `~/.local/bin/ariadeck` so you can run it from any directory:

```bash
pnpm run install:cli         # or: ./scripts/ariadeck install
ariadeck                     # launch single-process UI + API + MCP server & open browser
ariadeck --open-app          # open Desktop UI in a standalone Chromium --app window
ariadeck --daemon --open-app # run background daemon and open standalone app window
ariadeck --quit              # stop a running background daemon
ariadeck --dev               # launch hot-reload Vite + tsx watch dev servers
ariadeck --no-open           # start without opening a browser tab
ariadeck --port 4000         # override HTTP / UI port
ariadeck mcp                 # run stdio MCP server directly
ariadeck --help              # show all options
```

#### Install as a Linux Desktop Application

Install the Freedesktop `.desktop` launcher (`~/.local/share/applications/ariadeck.desktop`) and hicolor PNG/SVG application icons so you can start Ariadeck from your application menu or dock as a standalone window, and stop the background daemon from the dock's **Quit Ariadeck Daemon** action:

```bash
pnpm build
pnpm run install:cli         # recommended: puts `ariadeck` in ~/.local/bin
pnpm run install:desktop     # installs .desktop launcher and 512x512 PNG + SVG icons
```

Useful installer options:

```bash
./scripts/install-desktop.sh --browser chromium              # pin a specific browser binary
./scripts/install-desktop.sh --port 4000                     # launch on a custom port
./scripts/install-desktop.sh --wm-class chrome-localhost__-Ariadeck # override StartupWMClass
pnpm run uninstall:desktop                                   # remove launcher and icons
```

Clicking the Ariadeck desktop icon while the daemon is already running opens a new standalone window via a single-use bootstrap token without starting a duplicate daemon.

Or run the hot-reload development servers directly with `pnpm`:

```bash
pnpm dev
```

Or run them in separate terminals if you prefer:

```bash
pnpm dev:mcp      # Backend HTTP/SSE/MCP bridge on http://127.0.0.1:3456
pnpm dev:desktop  # Desktop web UI on http://localhost:5173 (proxies /api -> :3456)
```

> **First-time sign-in**: On startup, `ariadeck-mcp --http` automatically creates a user-private access token at `~/.config/ariadeck/auth-token` (`0600`) and prints a one-click `http://127.0.0.1:<port>/#token=<token>` URL (`3456` via `ariadeck`, `5173` via `pnpm dev`). Opening that URL (or picking the token file in the **Sign in to Ariadeck** screen) exchanges the token for an `HttpOnly` session cookie.

In the Desktop UI:

- **Double-click** empty canvas space (or use the bottom quick toolbar) to create a new card.
- **Drag** cards freely to arrange them (positions persist automatically to SQLite), or click a card's **Pin** icon (or **Pin Position** in the Inspector Panel) to lock it against dragging, alignment, and auto-layout.
- **Undo / Redo** card moves, multi-card alignments, and auto-layout changes via `Ctrl/Cmd + Z` / `Ctrl/Cmd + Shift + Z` (or the bottom toolbar buttons).
- **Configure Auto-Layout / Auto-Arrange**: Clicking **Auto-Layout** (Flow) or **Auto-Arrange** (Flat) opens a settings popover to review pinned cards, toggle **Grid Layout** (orthogonal rows & columns) and **Snap Drag to Grid**, and tune per-`relationType` link weights (`0.0`–`3.0`, where `0` ignores that link type) before applying.
- **Multi-select & Align**: Hold `Shift` and click cards or drag a selection box (`Shift + drag`) to select multiple cards, then use the top alignment toolbar to line them up evenly in a **Row** or **Column**, align edges/centers, **Distribute** evenly between endpoints, or bulk **Pin / Unpin**.
- **Double-click** a card title for inline renaming, or **single-click** a card to open the non-modal right Inspector Panel.
- **Attach JPEG/PNG images** by dragging files onto empty canvas space (creates new `image_cover` cards), dragging directly onto an existing card, pasting with `Ctrl/Cmd + V`, or using the **Images** gallery in the Inspector Panel. Switch between `standard`, `image_cover`, and `image_only` display modes, reorder or edit captions, and **double-click** a card image (or click the hover zoom button) to open the full-resolution Lightbox.
- **Drag** from a card's right handle to another card's left handle to add a dependency edge (or toggle **Loop** on Flow boards to create non-blocking `jump_back` return arcs; on **Flat** boards, pick `→` / `↔` / `—` edge directions and run **Auto-Arrange** force-directed layout).
- Click any edge label pill to edit its `relationType`, `direction` (on Flat boards), `styleVariant` (`solid`/`dashed`/`dotted`), and custom `label` inline.
- Use **Split Card** in the Inspector Panel to decompose a card into sequential or parallel child cards while preserving edges.
- Switch to the **Timeline** tab in the header (available on Flow boards) and click **Auto-Sort Timeline** to arrange cards horizontally by topological dependency depth. Drag cards across step columns (or use the arrow buttons) to adjust order manually; dependency ordering violations and `jump_back` return arcs (with **Show Loops** toggle and hover focus) are rendered in real time.
- **Switch Projects & Maintain Boards**: Use the header **Project** dropdown (or **Manage Projects...** in the **Ariadeck** menu) to organize boards by repository or workspace (`Default` is always present; deleting a project safely reassigns its boards). Open **Boards** to search, filter by `Flow`/`Flat`, sort by updated/created/title, toggle archived boards, move boards across projects, duplicate boards, archive/restore, or confirm-delete boards.
- **Share Project Board Sets**: Export or import an entire project's boards as a single `ariadeck-project-{slug}.json` bundle from **Manage Projects...** (or drop any `ariadeck-project` / `ariadeck-board` JSON file into **Load...**) to share board sets through external Git repositories (see [BOARD_JSON_FORMAT.md](docs/BOARD_JSON_FORMAT.md) and [DESIGN_PROJECTS.md](docs/DESIGN_PROJECTS.md)).
- Click the **Ariadeck** logo in the top-left corner to open the main menu (**Boards**, **Manage Projects...**, **New Board**, **Save...**, **Load...**, **Import Mermaid...**, and **Export...**).
- Use **Save...** / **Load...** for lossless schema-validated JSON backups and board templates (`ariadeck-{board_slug}.json`; see [BOARD_JSON_FORMAT.md](docs/BOARD_JSON_FORMAT.md)).
- Use **Import Mermaid...** to paste Mermaid `flowchart` / `graph` syntax (or Markdown with fenced ```` ```mermaid ```` blocks) or load `.mmd` / `.md` files with live preview, creating a new board or appending below cards on the current board (see [DESIGN_EXPORT.md](docs/DESIGN_EXPORT.md)).
- Use **Export...** to open the unified Export Board modal with live preview, clipboard copy, and download for **Markdown (`.md`)**, **Mermaid (`.mmd`)**, **Graphviz DOT (`.dot`)**, **SVG (`.svg`)**, and **PNG (`.png`)** snapshots (see [DESIGN_EXPORT.md](docs/DESIGN_EXPORT.md)).
- Use the **Sync** / **Conflict** badge in the header to synchronize with Google Drive (`Ariadeck/`) and review or resolve any offline sync conflicts in the Conflict Resolver modal.

### 2. Run the MCP Server (`ariadeck-mcp`)

The `ariadeck-mcp` CLI supports two transport modes:

- **Stdio Transport (default)** — for local MCP clients:
  ```bash
  pnpm --filter @ariadeck/mcp-server start
  ```
- **HTTP / SSE + Streamable HTTP MCP Transport** — for sharing `ariadeck.db` concurrently with `@ariadeck/desktop`:
  ```bash
  pnpm --filter @ariadeck/mcp-server dev
  ```
  This exposes:
  - REST API under `http://localhost:3456/api/*`
  - Real-time SSE stream at `http://localhost:3456/api/events` (automatically broadcasts both in-process `/mcp` updates and cross-process stdio MCP commits to the shared SQLite database)
  - Streamable HTTP MCP endpoint at `http://localhost:3456/mcp`

#### Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `ARIADECK_DB_PATH` | `${XDG_DATA_HOME:-~/.local/share}/ariadeck/ariadeck.db` | Path to the local SQLite database file (parent dir `0700`, DB/WAL/SHM files `0600` on POSIX). |
| `ARIADECK_PROJECT` | _(all / `"default"` on create)_ | Optional project ID or name (also `--project <id|name>`) scoping MCP board listing, creation, and imports to a workspace project. |
| `ARIADECK_MEDIA_DIR` | `${XDG_DATA_HOME:-~/.local/share}/ariadeck/media` | Content-Addressed Storage (CAS) root for original JPEG/PNG files and `sharp`-generated WebP thumbnails (`0700`/`0600` on POSIX). |
| `ARIADECK_MAX_IMAGE_BYTES` | `15728640` (15 MiB) | Maximum allowed byte size for uploaded or MCP-attached JPEG/PNG images. |
| `ARIADECK_ALLOWED_MEDIA_DIRS` | _(unset — `file_path` disabled)_ | OS path-delimited (`:` on POSIX, `;` on Windows) directories allowed for MCP `source.type === "file_path"` image reads. Strict opt-in: when unset, only `base64` input is accepted. |
| `ARIADECK_PORT` | `3456` | Port for the HTTP / SSE / Streamable HTTP MCP server. |
| `ARIADECK_HTTP` | `false` | Set to `true` to start in HTTP mode without passing `--http`. |
| `ARIADECK_ALLOW_REMOTE` | `false` | Set to `true` (or pass `--allow-remote`) to bind beyond `127.0.0.1` for LAN/remote access. |
| `ARIADECK_HOST` | `0.0.0.0` (with `--allow-remote`) | Bind address when remote access is explicitly enabled (otherwise locked to `127.0.0.1`). |
| `ARIADECK_AUTH_TOKEN` | _(loaded from `auth-token` file)_ | Access token override for browser login (`HttpOnly` session cookie) and HTTP `/mcp` Bearer authentication. |
| `ARIADECK_AUTH_TOKEN_FILE` | `${XDG_CONFIG_HOME:-~/.config}/ariadeck/auth-token` | User-private (`0600`) file storing the persistent access token (auto-generated if absent). |
| `ARIADECK_NO_AUTH` | `false` | Set to `true` (or pass `--no-auth`) to disable loopback-only auth on `127.0.0.1` (forbidden with `--allow-remote`). |
| `ARIADECK_CORS_ORIGINS` | _(loopback only)_ | Comma-separated extra allowed browser origins when accessing remotely (e.g. `http://192.168.1.10:5173`). |
| `ARIADECK_BROWSER` | _(auto-detect Chromium → `xdg-open`)_ | Explicit browser command or path for `--open-app`. |
| `ARIADECK_WM_CLASS` | `chrome-127.0.0.1__-Ariadeck` | Window class override (`--class`) for Chromium `--app` windows. |
| `ARIADECK_BROWSER_PROFILE_DIR` | `${XDG_DATA_HOME:-~/.local/share}/ariadeck/browser-profile` | Isolated `0700` Chromium `--user-data-dir` used by `--open-app`. |
| `ARIADECK_PID_FILE` | `${XDG_RUNTIME_DIR:-~/.local/share}/ariadeck/ariadeck.pid` | PID file path (`0600`) used by `--daemon` and `--quit`. |
| `ARIADECK_LOG_FILE` | `${XDG_CACHE_HOME:-~/.cache}/ariadeck/ariadeck.log` | Log file path (`0600`) written by background `--daemon` instances. |
| `ARIADECK_GDRIVE_ACCESS_TOKEN` | _(unset)_ | Optional Google Drive OAuth bearer token enabling remote sync under `Ariadeck/`. |

#### Security, Multi-User Hosts & Remote Access

To protect your boards even on shared multi-user Linux hosts:

- **Default XDG Private Storage**: By default, the SQLite database is stored in `${XDG_DATA_HOME:-~/.local/share}/ariadeck/ariadeck.db` (`0700` directory, `0600` DB/WAL/SHM files) and the persistent 256-bit access token is stored in `${XDG_CONFIG_HOME:-~/.config}/ariadeck/auth-token` (`0700` directory, `0600` file).
- **Always-On Loopback Authentication**: `@ariadeck/mcp-server --http` binds strictly to `127.0.0.1` and enforces token authentication by default so other local users on the same machine cannot access your boards. Pass `--no-auth` only on trusted single-user setups when you explicitly want unauthenticated loopback access.
- **Browser Sign-In**: Auto-launched browser windows (`ariadeck` and `ariadeck --open-app`) authenticate using a single-use, 30-second in-memory bootstrap token (`/?bootstrap=<nonce>`) so the persistent access token is never exposed via `/proc/<pid>/cmdline`. Manual access via the printed one-click `http://127.0.0.1:5173/#token=<token>` URL (in foreground mode) or selecting `~/.config/ariadeck/auth-token` in the **Sign in to Ariadeck** screen remains fully supported.
- **External HTTP MCP Clients**: Authenticate via `Authorization: Bearer <token>`.
- **Android Sandbox**: `@ariadeck/android` runs local-first inside Android's per-app Linux UID sandbox (`/data/user/0/<appId>/`) without opening a local TCP server; future remote-server sync will store tokens in app-private / Android Keystore-backed storage.

To enable remote/LAN access safely:

```bash
ARIADECK_AUTH_TOKEN="your-strong-passphrase" \
ARIADECK_CORS_ORIGINS="http://<host-ip>:5173" \
pnpm --filter @ariadeck/mcp-server exec tsx src/cli.ts --http --allow-remote
```

#### Example MCP Client Configuration

Configure an MCP-compatible AI client (such as Antigravity or Claude Desktop) from the repository root:

```json
{
  "mcpServers": {
    "ariadeck": {
      "command": "pnpm",
      "args": ["--filter", "@ariadeck/mcp-server", "start"],
      "env": {
        "ARIADECK_DB_PATH": "./ariadeck.db"
      }
    }
  }
}
```

#### Exposed MCP Capabilities

- **Resources**:
  - `ariadeck://project/list`
  - `ariadeck://project/{project_id}/boards`
  - `ariadeck://board/list`
  - `ariadeck://board/{board_id}/graph`
  - `ariadeck://board/{board_id}/summary`
- **Tools**:
  - `list_projects`, `create_project`, `update_project`, `delete_project`, `export_project_json`, `import_project_json`
  - `list_boards`, `create_board`, `update_board`, `move_board`, `duplicate_board`, `archive_board`, `delete_board`, `convert_board_type`
  - `create_card`, `update_card`, `delete_card`
  - `attach_image_to_card`, `create_image_card`, `set_cover_image`, `update_card_attachment`, `remove_card_attachment`
  - `connect_cards`, `update_edge`, `disconnect_cards`
  - `split_card`, `merge_cards`, `insert_intermediate_card`
  - `compute_timeline_layout`, `compute_timeline`, `export_board_markdown`, `export_board_mermaid`, `export_board_graphviz`, `export_board_svg`, `export_board_png`, `export_board_json`, `import_board_json`, `import_board_mermaid`
- **Prompts**:
  - `analyze_and_split_complex_cards`
  - `find_and_merge_duplicates`
  - `check_plot_or_task_gaps`

### 3. Cross-LLM Agent Skill (`.agents/skills/ariadeck-mcp`)

Ariadeck includes a portable Agent Skill at [`.agents/skills/ariadeck-mcp/SKILL.md`](.agents/skills/ariadeck-mcp/SKILL.md) that teaches LLM agents how to inspect boards, preserve DAG invariants, apply atomic splits/merges, fill dependency gaps, and sort timelines via `ariadeck-mcp`.

- **Antigravity, Gemini CLI, and OpenAI Codex CLI**: Automatically discover `.agents/skills/ariadeck-mcp/` inside this repository. To make the skill (and optionally the `ariadeck` MCP server) available globally from *other* workspaces in Antigravity, run:
  ```bash
  ./scripts/install-antigravity-skill.sh            # Install global skill symlink
  ./scripts/install-antigravity-skill.sh --with-mcp # Also register MCP server in ~/.gemini/config/mcp_config.json
  ```
  Pass `--copy` to copy instead of symlinking, or `--uninstall` to remove it.
- **Claude Code / Cursor**: Copy or symlink `.agents/skills/ariadeck-mcp` into `.claude/skills/ariadeck-mcp` (or `.cursor/skills/ariadeck-mcp`).
- See [Client Setup Guide](.agents/skills/ariadeck-mcp/references/client-setup.md) for client-specific MCP configuration snippets.

### 4. Run the Android Mobile UI (`@ariadeck/android`)

Preview the touch-optimized mobile UI in your browser:

```bash
pnpm dev:android
```

Build and sync with Capacitor for native Android Studio builds (customize `appId` in `apps/android/capacitor.config.ts` before publishing):

```bash
pnpm --filter @ariadeck/android build
pnpm --filter @ariadeck/android cap:sync
pnpm --filter @ariadeck/android cap:open
```

### 5. Build a Self-Executable Container (MINCS Polecat)

On Linux, you can package Ariadeck (Node.js, `@ariadeck/mcp-server`, `@ariadeck/core` with `better-sqlite3` and `sharp`, the built Desktop UI, and minimal fonts for PNG snapshots) into a single rootless self-executable `.sh` container bundle using [MINCS `polecat`](https://github.com/mhiramat/mincs).

#### Prerequisites

- **Build-time**: `polecat` (from MINCS), `squashfs-tools` (`mksquashfs`), `strace`, `binutils` (`readelf`), and `curl`
- **Runtime**: rootless `squashfuse` (recommended for instant startup) or `unsquashfs` (`squashfs-tools`), or root loop-mount support; `pasta` (from `passt`) when using `-p` port forwarding in rootless mode

#### Build the Bundle

```bash
pnpm run build:polecat
```

This runs [`scripts/build-polecat.sh`](scripts/build-polecat.sh), stages production dependencies, exercises HTTP/UI, image attachment, PNG export, and MCP endpoints during `polecat` trapping, strips temporary test data, and writes the self-executable bundle to `dist/ariadeck.sh`.

Useful builder options:

```bash
./scripts/build-polecat.sh -o ./dist/ariadeck.sh           # custom output path
./scripts/build-polecat.sh --comp zstd                     # SquashFS compressor (default: auto)
./scripts/build-polecat.sh --port 13456                    # override loopback probe port
./scripts/build-polecat.sh --no-cjk-font                   # omit CJK fallback font for smaller bundle
./scripts/build-polecat.sh -f tgz -o ./dist/ariadeck.tgz   # export minimal rootfs tarball for marten import
./scripts/build-polecat.sh --skip-build                    # reuse existing workspace dist/ outputs
```

#### Run the Container

Bind-mount a host directory to `/data` to persist `ariadeck.db`, `media/`, and `auth-token`:

```bash
mkdir -p ./ariadeck-data

# 1. Inspect bundled command, target architecture, and detected listening port
./dist/ariadeck.sh --info

# 2. Foreground HTTP + Desktop UI + Streamable HTTP MCP on http://127.0.0.1:3456
./dist/ariadeck.sh -b "$PWD/ariadeck-data:/data"

# 3. Background + isolated network namespace + port forwarding (requires --allow-remote to bind 0.0.0.0; token auth stays enforced)
./dist/ariadeck.sh -B -p 13456:3456 -b "$PWD/ariadeck-data:/data" -- --allow-remote

# 4. Run as a stdio MCP server (for local MCP clients)
./dist/ariadeck.sh -b "$PWD/ariadeck-data:/data" -- mcp
```

To stop a `-B` background container, send `SIGTERM` to the PID inside the temporary directory printed at startup (`kill -TERM "$(cat "$DIR/tmp/pid")"`).

## Development & Testing

Run typechecking, production builds, and the full Vitest test suite across all workspace packages:

```bash
pnpm typecheck
pnpm build
pnpm test
```

Run tests for an individual package:

```bash
pnpm --filter @ariadeck/core test
pnpm --filter @ariadeck/mcp-server test
pnpm --filter @ariadeck/desktop test
pnpm --filter @ariadeck/android test
```

## License

Ariadeck is licensed under the [Apache License, Version 2.0](LICENSE).
