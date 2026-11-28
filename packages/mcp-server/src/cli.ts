#!/usr/bin/env node
import { existsSync, mkdirSync } from 'node:fs';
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
import { SessionAuthManager } from './auth.js';
import { ExternalChangeWatcher } from './externalChangeWatcher.js';
import { createHttpApp } from './httpServer.js';
import { createAriadeckMcpServer, MCP_DEVICE_ID } from './mcpServer.js';
import {
  ensurePrivateDirectory,
  loadOrCreateAuthTokenFile,
  parseAllowedMediaDirs,
  resolveDbPath,
  resolveMediaDir,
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

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const httpMode = args.has('--http') || process.env.ARIADECK_HTTP === 'true';
  const allowRemote =
    args.has('--allow-remote') || process.env.ARIADECK_ALLOW_REMOTE === 'true';
  const noAuth = args.has('--no-auth') || process.env.ARIADECK_NO_AUTH === 'true';
  const uiDirArg = getArgValue(argv, '--ui-dir') ?? process.env.ARIADECK_UI_DIR?.trim();
  const portArg = getArgValue(argv, '--port') ?? process.env.ARIADECK_PORT;

  if (allowRemote && noAuth) {
    console.error(
      '[ariadeck-mcp] Refusing to start: --no-auth cannot be combined with --allow-remote.'
    );
    process.exit(1);
  }

  const customDbPath = Boolean(process.env.ARIADECK_DB_PATH?.trim());
  const dbPath = resolveDbPath();
  const port = Number(portArg ?? '3456');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`[ariadeck-mcp] Invalid port value: "${String(portArg)}".`);
    process.exit(1);
  }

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

  // Bind strictly to loopback by default; require --allow-remote for non-loopback access.
  const host = allowRemote
    ? (process.env.ARIADECK_HOST ?? '0.0.0.0')
    : '127.0.0.1';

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
        const loaded = loadOrCreateAuthTokenFile(resolveTokenFilePath());
        authToken = loaded.token;
        tokenFileUsed = loaded.tokenFilePath;
        tokenFileCreated = loaded.created;
        tokenPermissionsRepaired = loaded.repairedPermissions;
      }
    }

    const authManager = new SessionAuthManager(authToken);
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
      allowedOrigins,
      externalChangeWatcher,
      uiDir: resolvedUiDir,
    });

    // Expose stateless Streamable HTTP MCP transport protected by the same auth middleware
    app.post('/mcp', authManager.middleware(), async (req, res) => {
      const mcpServer = createAriadeckMcpServer(service, {
        mediaService,
        allowedMediaDirs,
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

    const server = app.listen(port, host, () => {
      console.error(
        `[ariadeck-mcp] HTTP/SSE bridge and MCP endpoint listening on http://${host}:${port} (db: ${dbPath})`
      );
      if (allowRemote) {
        console.error(
          `[ariadeck-mcp] Remote access ENABLED (--allow-remote). Token authentication is enforced.`
        );
      } else if (noAuth) {
        console.error(
          `[ariadeck-mcp] WARNING: Loopback authentication disabled (--no-auth). Any local user can connect to 127.0.0.1:${port}.`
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
      if (authToken) {
        const uiPort = resolvedUiDir ? String(port) : (process.env.ARIADECK_DESKTOP_PORT ?? '5173');
        console.error(
          `[ariadeck-mcp] Open Desktop UI with one-click sign-in:\n  http://${displayHost}:${uiPort}/#token=${authToken}`
        );
      } else if (resolvedUiDir) {
        console.error(`[ariadeck-mcp] Open Desktop UI:\n  http://${displayHost}:${port}/`);
      }
    });

    const shutdown = async () => {
      externalChangeWatcher.stop();
      server.close();
      await storage.close();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
  } else {
    const mcpServer = createAriadeckMcpServer(service, {
      mediaService,
      allowedMediaDirs,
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
  console.error('[ariadeck-mcp] Fatal startup error:', error);
  process.exit(1);
});
