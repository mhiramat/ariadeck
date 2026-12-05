# DESIGN_LAUNCHER.md: Linux Desktop App Launcher & Daemon Lifecycle

## 1. Overview & Objectives

This document specifies Ariadeck's standalone Linux desktop application launcher, background daemon lifecycle, and Freedesktop `.desktop` integration.

When launched from the desktop menu or via `ariadeck --daemon --open-app`, Ariadeck runs its local HTTP/SSE/MCP backend in the background and opens the Desktop UI in a standalone, chromeless Chromium `--app` window (with automatic fallback to `xdg-open` / `open` when no Chromium-family browser is installed).

### Design Goals

1. **Native-Like Standalone Window**: Launch the Desktop UI in an isolated Chromium `--app` window (`--user-data-dir`, `--profile-directory=Ariadeck`, `--class=chrome-127.0.0.1__-Ariadeck`, and `CHROME_DESKTOP=ariadeck.desktop`) that binds cleanly to Ariadeck's own dock/launcher icon on both GNOME Wayland and X11/XWayland without colliding with other local web apps using Chromium's `Default` profile.
2. **Multi-User Security (`/proc/<pid>/cmdline` Hardening)**: Never pass the persistent access token on a browser command line or write it into the daemon log file. Use an in-memory, single-use, 30-second TTL **One-Time Bootstrap Token** redeemed over `GET /?bootstrap=<nonce>`.
3. **Single-Instance Daemon & Reopen Flow**: Clicking the desktop icon while the daemon is already running mints a fresh bootstrap token via Bearer-authenticated `POST /api/auth/bootstrap` and opens a new window without spawning a duplicate server.
4. **Clean Daemon Management**: Provide `--daemon` (`-d`) with a synchronous FD 3 startup readiness handshake and `--quit` (`-q`) with Linux `/proc/<pid>/cmdline` verification to prevent accidental termination of unrelated processes.
5. **100% Backward Compatibility**: Preserve existing `/#token=<token>` one-click browser sign-in, `POST /api/auth/login` session cookie authentication, `Authorization: Bearer <token>` MCP/API access, and `--no-auth` mode.

---

## 2. Security Architecture

### 2.1 One-Time Bootstrap Token (`BootstrapStore`)

Passing a persistent token on a browser command line exposes it via `/proc/<pid>/cmdline` on multi-user Linux systems. To eliminate this risk:

1. `BootstrapStore` (`packages/mcp-server/src/auth.ts`) generates 256-bit cryptographically random hex tokens stored strictly in memory with a 30-second TTL (`DEFAULT_BOOTSTRAP_TTL_MS = 30_000`).
2. `GET /?bootstrap=<nonce>` runs **before** static asset serving:
   - In local-only mode (`allowRemote === false`), it validates the HTTP `Host` header against loopback hosts (`127.0.0.1`, `localhost`, `[::1]`) **before** consuming the token to defend against DNS rebinding.
   - It atomically looks up and deletes the token (`BootstrapStore.consume`).
   - If valid, it creates a session, sets the `HttpOnly; SameSite=Strict; Path=/` cookie (`ariadeck_session`), sets `Cache-Control: no-store`, and responds with `302 Found` to `/`.
   - If invalid, expired, or replayed, it responds with `401 Unauthorized` and never falls through to `index.html`.
3. `POST /api/auth/bootstrap` requires `Authorization: Bearer <token>` (session cookies are rejected) and returns `{ bootstrap_token, ttl_seconds }` with `Cache-Control: no-store`.

### 2.2 Strict File Permissions & Process Safety

- **PID file**: `${XDG_RUNTIME_DIR}/ariadeck/ariadeck.pid` (fallback `${XDG_DATA_HOME:-~/.local/share}/ariadeck/ariadeck.pid`), directory `0700`, file `0600`.
- **Daemon log file**: `${XDG_CACHE_HOME:-~/.cache}/ariadeck/ariadeck.log`, directory `0700`, file `0600`. Persistent access tokens are never logged in daemon mode.
- **Auth token file read on reopen**: Opened with `O_RDONLY | O_NOFOLLOW` and verified with `fstat` to be a regular file with no group/other permissions (`mode & 0o077 === 0`). HTTP redirects are disabled (`redirect: 'manual'`) when sending the `Authorization: Bearer` header.
- **Isolated Chromium profile**: `${XDG_DATA_HOME:-~/.local/share}/ariadeck/browser-profile`, created as `0700`, verified via `lstat` to be a real directory (symlinks rejected).
- **Safe termination (`--quit`)**: On Linux, `/proc/<pid>/status` (excluding zombies) and `/proc/<pid>/cmdline` (verifying `ariadeck`) are checked before sending `SIGTERM` (with `SIGKILL` fallback after 5 seconds).

---

## 3. Standalone Browser Launcher & Wayland Dock Association

`packages/mcp-server/src/launcher.ts` resolves the browser in this priority order:

1. `--browser <cmd>` CLI flag
2. `ARIADECK_BROWSER` environment variable
3. Chromium-family auto-detection: `google-chrome`, `google-chrome-stable`, `chromium`, `chromium-browser`, `brave-browser`, `microsoft-edge`, `microsoft-edge-stable`
4. Fallback: `xdg-open` (Linux) or `open` (macOS)

For Chromium-family browsers, the launcher passes:

```text
--app=<targetUrl>
--class=chrome-127.0.0.1__-Ariadeck
--user-data-dir=<browserProfileDir>
--profile-directory=Ariadeck
--no-first-run
--no-default-browser-check
```

and sets `CHROME_DESKTOP=ariadeck.desktop` in the detached child environment.

Under GNOME Wayland, Chromium emits a window `app_id` of the form `chrome-<host>__-<profile-directory>` (omitting the port). Using `--profile-directory=Ariadeck` produces `chrome-127.0.0.1__-Ariadeck`, matching `StartupWMClass=chrome-127.0.0.1__-Ariadeck` in `desktop/ariadeck.desktop` and preventing dock-icon collisions with other local Chromium `--app` tools using the `Default` profile. Custom bind hosts or profiles can override this via `--wm-class` / `ARIADECK_WM_CLASS`.

---

## 4. Freedesktop Desktop Entry & Installer

- **`desktop/ariadeck.desktop`**: Desktop Entry template with `Exec=ariadeck --daemon --open-app`, `Icon=ariadeck`, `StartupWMClass=chrome-127.0.0.1__-Ariadeck`, and `[Desktop Action Quit]` (`Exec=ariadeck --quit`).
- **`apps/desktop/public/icon.png`** & **`apps/desktop/public/manifest.webmanifest`**: 512×512 PNG icon (rendered from `favicon.svg`) and standalone Web App Manifest served with `application/manifest+json`.
- **`scripts/install-desktop.sh`**: Installs `ariadeck.desktop` into `${XDG_DATA_HOME:-~/.local/share}/applications/` and hicolor PNG/SVG icons into `icons/hicolor/{512x512,scalable}/apps/`, applies Freedesktop `Exec` argument escaping, validates via `desktop-file-validate`, and refreshes desktop/icon caches. Exposed via `pnpm run install:desktop` and `pnpm run uninstall:desktop`.
