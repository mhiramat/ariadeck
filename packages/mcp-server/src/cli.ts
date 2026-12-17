#!/usr/bin/env node
import { existsSync, mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  BoardGraphService,
  BoardSyncEngine,
  GoogleDriveSyncAdapter,
  MediaService,
  resolveMaxImageBytes,
} from '@ariadeck/core';
import { SqliteStorageAdapter } from '@ariadeck/core/sqlite';
import { NodeMediaStorageAdapter } from '@ariadeck/core/media-node';
import { BootstrapStore, DEFAULT_BOOTSTRAP_TTL_MS, SessionAuthManager } from './auth.js';
import {
  checkRunningDaemon,
  DAEMON_CHILD_ENV_VAR,
  notifyDaemonParent,
  openExistingDaemonWindow,
  removeOwnPidFile,
  removePidFile,
  spawnDaemonProcess,
  terminateProcess,
  writePidFile,
} from './daemon.js';
import { ExternalChangeWatcher } from './externalChangeWatcher.js';
import { createHttpApp } from './httpServer.js';
import {
  buildLaunchHostPort,
  openAppWindow,
  openDefaultBrowser,
} from './launcher.js';
import { createAriadeckMcpServer, MCP_DEVICE_ID } from './mcpServer.js';
import {
  ensurePrivateDirectory,
  loadOrCreateAuthTokenFile,
  parseAllowedMediaDirs,
  resolveBrowserProfileDir,
  resolveDbPath,
  resolveLogFilePath,
  resolveMediaDir,
  resolvePidFilePath,
  resolveTokenFilePath,
  restrictSqliteFilePermissions,
} from './userPaths.js';

function getArgValue(argv: string[], flag: string): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const entry = argv[i]!;
    if (entry === flag && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (entry.startsWith(`${flag}=`)) {
      return entry.slice(flag.length + 1);
    }
  }
  return undefined;
}

function stripDaemonFlags(argv: string[]): string[] {
  const out: string[] = [];
  let hasHttp = false;
  for (const arg of argv) {
    if (arg === '--daemon' || arg === '-d') {
      continue;
    }
    if (arg === '--http') {
      hasHttp = true;
    }
    out.push(arg);
  }
  if (!hasHttp) {
    out.unshift('--http');
  }
  return out;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const isDaemonChild = process.env[DAEMON_CHILD_ENV_VAR] === '1';
  const daemonMode = args.has('--daemon') || args.has('-d');
  const quitMode = args.has('--quit') || args.has('-q');
  const openApp = args.has('--open-app');
  const openBrowser = args.has('--open');
  const httpMode =
    args.has('--http') ||
    process.env.ARIADECK_HTTP === 'true' ||
    daemonMode ||
    isDaemonChild;
  const allowRemote =
    args.has('--allow-remote') || process.env.ARIADECK_ALLOW_REMOTE === 'true';
  const noAuth = args.has('--no-auth') || process.env.ARIADECK_NO_AUTH === 'true';
  const uiDirArg = getArgValue(argv, '--ui-dir') ?? process.env.ARIADECK_UI_DIR?.trim();
  const portArg = getArgValue(argv, '--port') ?? process.env.ARIADECK_PORT;
  const browserArg = getArgValue(argv, '--browser') ?? process.env.ARIADECK_BROWSER?.trim();
  const pidFileArg = getArgValue(argv, '--pid-file');
  const logFileArg = getArgValue(argv, '--log-file');
  const wmClassArg = getArgValue(argv, '--wm-class') ?? process.env.ARIADECK_WM_CLASS?.trim();
  const projectArg = getArgValue(argv, '--project') ?? process.env.ARIADECK_PROJECT?.trim();

  const pidFilePath = pidFileArg ? resolve(pidFileArg) : resolvePidFilePath();
  const logFilePath = logFileArg ? resolve(logFileArg) : resolveLogFilePath();
  const browserProfileDir = resolveBrowserProfileDir();
  const tokenFilePath = resolveTokenFilePath();

  // Handle --quit before starting any server
  if (quitMode) {
    const status = checkRunningDaemon(pidFilePath);
    if (!status.running) {
      if (status.pid > 0) {
        removePidFile(pidFilePath);
      }
      console.log('Ariadeck daemon is not running.');
      process.exit(0);
    }
    await terminateProcess(status.pid);
    removePidFile(pidFilePath);
    console.log(`Stopped Ariadeck daemon (PID: ${status.pid}).`);
    process.exit(0);
  }

  if (allowRemote && noAuth) {
    console.error(
      '[ariadeck-mcp] Refusing to start: --no-auth cannot be combined with --allow-remote.'
    );
    process.exit(1);
  }

  const port = Number(portArg ?? '3456');
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`[ariadeck-mcp] Invalid port value: "${String(portArg)}".`);
    process.exit(1);
  }

  // Bind strictly to loopback by default; require --allow-remote for non-loopback access.
  const host = allowRemote
    ? (process.env.ARIADECK_HOST ?? '0.0.0.0')
    : '127.0.0.1';

  // Handle parent-side --daemon launch (and reopen if an instance is already running)
  if (daemonMode && !isDaemonChild) {
    const status = checkRunningDaemon(pidFilePath);
    if (status.running) {
      if (openApp) {
        try {
          await openExistingDaemonWindow({
            host,
            port,
            tokenFilePath,
            envAuthToken: process.env.ARIADECK_AUTH_TOKEN,
            preferredBrowser: browserArg,
            userDataDir: browserProfileDir,
            wmClass: wmClassArg,
          });
          console.log(
            `Ariadeck is already running (PID: ${status.pid}). Opened standalone app window.`
          );
          process.exit(0);
        } catch (err) {
          console.error(
            `Error: Ariadeck is already running (PID: ${status.pid}), and opening app window failed: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
          process.exit(1);
        }
      }
      console.error(
        `Error: Ariadeck is already running (PID: ${status.pid}). Use 'ariadeck --quit' to stop it.`
      );
      process.exit(1);
    }

    const scriptPath = process.argv[1];
    if (!scriptPath) {
      console.error('[ariadeck-mcp] Unable to determine CLI script path for daemonization.');
      process.exit(1);
    }

    const childArgs = [scriptPath, ...stripDaemonFlags(argv)];
    try {
      const ready = await spawnDaemonProcess({
        childArgs,
        logFilePath,
      });
      const readyPort = ready.port ?? port;
      const launchHostPort = buildLaunchHostPort(host, readyPort);
      console.log(
        `Ariadeck daemon started (PID: ${ready.pid ?? 'unknown'}, http://${launchHostPort}).`
      );
      console.log(`Log file: ${logFilePath}`);
      if (ready.warning) {
        console.error(`Warning: ${ready.warning}`);
      }
      process.exit(0);
    } catch (err) {
      console.error(
        `Error: ${err instanceof Error ? err.message : String(err)}`
      );
      process.exit(1);
    }
  }

  // Reopen existing daemon window when invoked in foreground with --open-app
  if (httpMode && openApp && !isDaemonChild) {
    const status = checkRunningDaemon(pidFilePath);
    if (status.running && status.pid !== process.pid) {
      try {
        await openExistingDaemonWindow({
          host,
          port,
          tokenFilePath,
          envAuthToken: process.env.ARIADECK_AUTH_TOKEN,
          preferredBrowser: browserArg,
          userDataDir: browserProfileDir,
          wmClass: wmClassArg,
        });
        console.log(
          `Ariadeck is already running (PID: ${status.pid}). Opened standalone app window.`
        );
        process.exit(0);
      } catch (err) {
        console.error(
          `Error: Ariadeck is already running (PID: ${status.pid}), and opening app window failed: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
        process.exit(1);
      }
    }
  }

  const customDbPath = Boolean(process.env.ARIADECK_DB_PATH?.trim());
  const dbPath = resolveDbPath();

  let resolvedUiDir: string | undefined;
  if (uiDirArg) {
    const candidate = resolve(uiDirArg);
    if (existsSync(join(candidate, 'index.html'))) {
      resolvedUiDir = candidate;
    } else {
      console.error(
        `[ariadeck-mcp] Warning: Desktop UI bundle not found at ${candidate} (missing index.html).`
      );
    }
  }

  // Ensure DB parent directory exists (0700 when using default XDG data dir)
  if (dbPath !== ':memory:') {
    if (customDbPath) {
      mkdirSync(dirname(dbPath), { recursive: true });
    } else {
      ensurePrivateDirectory(dirname(dbPath));
    }
  }

  const customMediaDir = Boolean(process.env.ARIADECK_MEDIA_DIR?.trim());
  const mediaDir = resolveMediaDir();
  if (customMediaDir) {
    mkdirSync(mediaDir, { recursive: true });
  } else {
    ensurePrivateDirectory(mediaDir);
  }

  const storage = new SqliteStorageAdapter(dbPath);
  await storage.initialize();
  restrictSqliteFilePermissions(dbPath);

  const service = new BoardGraphService(storage, { deviceId: MCP_DEVICE_ID });
  const mediaStorage = new NodeMediaStorageAdapter(mediaDir);
  const maxImageBytes = resolveMaxImageBytes(process.env.ARIADECK_MAX_IMAGE_BYTES);
  const mediaService = new MediaService(storage, service, mediaStorage, {
    deviceId: MCP_DEVICE_ID,
    maxImageBytes,
  });
  const allowedMediaDirs = parseAllowedMediaDirs();

  let defaultProjectId: string | undefined;
  if (projectArg) {
    const existingProjects = await service.listProjects();
    const matched = existingProjects.find(
      (p) => p.id === projectArg || p.name.toLowerCase() === projectArg.toLowerCase()
    );
    if (matched) {
      defaultProjectId = matched.id;
    } else {
      const created = await service.createProject({ name: projectArg }, { deviceId: MCP_DEVICE_ID });
      defaultProjectId = created.id;
    }
    console.error(`[ariadeck-mcp] Scoped default project: ${projectArg} (id: ${defaultProjectId})`);
  }

  // Opportunistic reference-counted GC for long-expired soft-deleted blobs (30-day retention)
  void mediaService.runMediaGarbageCollection(30).catch((err) => {
    console.error('[ariadeck-mcp] Startup media GC warning:', err);
  });

  if (httpMode) {
    const gdriveToken = process.env.ARIADECK_GDRIVE_ACCESS_TOKEN;
    const syncEngine = gdriveToken
      ? new BoardSyncEngine(
          storage,
          new GoogleDriveSyncAdapter({ getAccessToken: async () => gdriveToken }),
          { deviceId: MCP_DEVICE_ID, eventBus: service.eventBus }
        )
      : undefined;

    let authToken: string | null = null;
    let tokenFileUsed: string | null = null;
    let tokenFileCreated = false;
    let tokenPermissionsRepaired = false;

    if (!noAuth) {
      const envToken = process.env.ARIADECK_AUTH_TOKEN?.trim();
      if (envToken) {
        authToken = envToken;
      } else {
        const loaded = loadOrCreateAuthTokenFile(tokenFilePath);
        authToken = loaded.token;
        tokenFileUsed = loaded.tokenFilePath;
        tokenFileCreated = loaded.created;
        tokenPermissionsRepaired = loaded.repairedPermissions;
      }
    }

    const authManager = new SessionAuthManager(authToken);
    const bootstrapStore = new BootstrapStore();
    const allowedOrigins = (process.env.ARIADECK_CORS_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const externalChangeWatcher = new ExternalChangeWatcher(storage, service.eventBus, {
      onError: (err) => {
        console.error('[ariadeck-mcp] External DB watch error:', err);
      },
    });

    const app = createHttpApp(service, {
      syncEngine,
      mediaService,
      authManager,
      bootstrapStore,
      allowRemote,
      allowedOrigins,
      externalChangeWatcher,
      uiDir: resolvedUiDir,
    });

    // Expose stateless Streamable HTTP MCP transport protected by the same auth middleware
    app.post('/mcp', authManager.middleware(), async (req, res) => {
      const mcpServer = createAriadeckMcpServer(service, {
        mediaService,
        allowedMediaDirs,
        defaultProjectId,
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      res.on('close', () => {
        void transport.close();
        void mcpServer.close();
      });
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    });

    const server = app.listen(port, host);

    server.on('error', (err) => {
      const message = `Failed to listen on http://${host}:${port}: ${err.message}`;
      console.error(`[ariadeck-mcp] ${message}`);
      notifyDaemonParent({ status: 'error', message });
      void storage.close().finally(() => process.exit(1));
    });

    server.on('listening', () => {
      void (async () => {
        const addr = server.address() as AddressInfo | null;
        const actualPort = addr?.port ?? port;

        try {
          writePidFile(pidFilePath, process.pid);
        } catch (err) {
          console.error(
            `[ariadeck-mcp] Warning: failed to write PID file ${pidFilePath}:`,
            err
          );
        }

        console.error(
          `[ariadeck-mcp] HTTP/SSE bridge and MCP endpoint listening on http://${host}:${actualPort} (db: ${dbPath})`
        );
        if (allowRemote) {
          console.error(
            `[ariadeck-mcp] Remote access ENABLED (--allow-remote). Token authentication is enforced.`
          );
        } else if (noAuth) {
          console.error(
            `[ariadeck-mcp] WARNING: Loopback authentication disabled (--no-auth). Any local user can connect to 127.0.0.1:${actualPort}.`
          );
        } else {
          console.error(
            `[ariadeck-mcp] Local-only mode (127.0.0.1) with token authentication ENABLED.`
          );
        }

        if (tokenFileUsed) {
          if (tokenFileCreated) {
            console.error(
              `[ariadeck-mcp] Created user-private access token (0600): ${tokenFileUsed}`
            );
          } else {
            console.error(
              `[ariadeck-mcp] Loaded user-private access token: ${tokenFileUsed}`
            );
          }
          if (tokenPermissionsRepaired) {
            console.error(
              `[ariadeck-mcp] Tightened overly permissive permissions on ${tokenFileUsed} to 0600.`
            );
          }
        }

        if (resolvedUiDir) {
          console.error(`[ariadeck-mcp] Serving Desktop UI from: ${resolvedUiDir}`);
        }

        const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;
        if (!isDaemonChild) {
          if (authToken) {
            const uiPort = resolvedUiDir
              ? String(actualPort)
              : (process.env.ARIADECK_DESKTOP_PORT ?? '5173');
            console.error(
              `[ariadeck-mcp] Open Desktop UI with one-click sign-in:\n  http://${displayHost}:${uiPort}/#token=${authToken}`
            );
          } else if (resolvedUiDir) {
            console.error(
              `[ariadeck-mcp] Open Desktop UI:\n  http://${displayHost}:${actualPort}/`
            );
          }
        }

        let launchWarning: string | undefined;
        if (openApp || openBrowser) {
          const launchHostPort = buildLaunchHostPort(host, actualPort);
          const targetUrl = authToken
            ? `http://${launchHostPort}/?bootstrap=${encodeURIComponent(
                bootstrapStore.issue(DEFAULT_BOOTSTRAP_TTL_MS)
              )}`
            : `http://${launchHostPort}/`;

          try {
            if (openApp) {
              await openAppWindow(targetUrl, {
                preferredBrowser: browserArg,
                userDataDir: browserProfileDir,
                wmClass: wmClassArg,
              });
            } else {
              await openDefaultBrowser(targetUrl);
            }
          } catch (err) {
            launchWarning = `Failed to open browser window: ${
              err instanceof Error ? err.message : String(err)
            }`;
            console.error(`[ariadeck-mcp] Warning: ${launchWarning}`);
          }
        }

        notifyDaemonParent({
          status: 'ready',
          pid: process.pid,
          port: actualPort,
          ...(launchWarning ? { warning: launchWarning } : {}),
        });
      })();
    });

    const shutdown = async () => {
      externalChangeWatcher.stop();
      removeOwnPidFile(pidFilePath, process.pid);
      server.close();
      await storage.close();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
  } else {
    if (openApp || openBrowser) {
      console.error(
        '[ariadeck-mcp] Warning: --open-app/--open ignored in stdio MCP server mode.'
      );
    }
    const mcpServer = createAriadeckMcpServer(service, {
      mediaService,
      allowedMediaDirs,
      defaultProjectId,
    });
    const transport = new StdioServerTransport();
    await mcpServer.connect(transport);
    console.error(`[ariadeck-mcp] Stdio MCP server running (db: ${dbPath})`);

    const shutdown = async () => {
      await mcpServer.close();
      await storage.close();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
  }
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('[ariadeck-mcp] Fatal startup error:', error);
  notifyDaemonParent({ status: 'error', message });
  process.exit(1);
});
