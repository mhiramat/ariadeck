import { describe, it, expect, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BoardGraphService, InMemoryStorageAdapter } from '@ariadeck/core';
import { BootstrapStore } from '../auth.js';
import {
  checkRunningDaemon,
  openExistingDaemonWindow,
  readAuthTokenFileStrict,
  readPidFile,
  removeOwnPidFile,
  terminateProcess,
  writePidFile,
} from '../daemon.js';
import { createHttpApp } from '../httpServer.js';

const execFileAsync = promisify(execFile);
const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const CLI_DIST = resolve(THIS_DIR, '..', '..', 'dist', 'cli.js');

async function getFreePort(): Promise<number> {
  return new Promise<number>((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as AddressInfo).port;
      srv.close(() => resolvePort(port));
    });
  });
}

async function waitForFileContent(
  filePath: string,
  predicate: (text: string) => boolean,
  timeoutMs = 5_000
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const content = await readFile(filePath, 'utf8');
      if (predicate(content)) {
        return content;
      }
    } catch {
      // Not created yet
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  return readFile(filePath, 'utf8').catch(() => '');
}

describe('Daemon PID, Strict Token Read, and Reopen Flow', () => {
  const tempDirs: string[] = [];
  const cleanupPids: number[] = [];

  async function makeTempDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    for (const pid of cleanupPids.splice(0)) {
      await terminateProcess(pid, 2_000).catch(() => {});
    }
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('writes, reads, and selectively cleans up PID files with 0600 permissions', async () => {
    const root = await makeTempDir('ariadeck-pid-test-');
    const pidFile = join(root, 'nested', 'ariadeck.pid');

    expect(readPidFile(pidFile)).toBeNull();
    writePidFile(pidFile, 42424);
    expect(readPidFile(pidFile)).toBe(42424);

    if (process.platform !== 'win32') {
      expect((await stat(pidFile)).mode & 0o777).toBe(0o600);
    }

    // Does not remove when recorded PID does not match
    removeOwnPidFile(pidFile, 99999);
    expect(readPidFile(pidFile)).toBe(42424);

    // Removes when recorded PID matches
    removeOwnPidFile(pidFile, 42424);
    expect(readPidFile(pidFile)).toBeNull();

    // Non-existent / stale PID reports running: false
    writePidFile(pidFile, 99999999);
    expect(checkRunningDaemon(pidFile)).toEqual({ pid: 99999999, running: false });
  });

  it('strictly validates auth token file permissions and rejects symlinks', async () => {
    const root = await makeTempDir('ariadeck-token-strict-');
    const tokenFile = join(root, 'auth-token');
    await writeFile(tokenFile, 'secret-token-value\n', { mode: 0o600 });

    expect(readAuthTokenFileStrict(tokenFile)).toBe('secret-token-value');

    if (process.platform !== 'win32') {
      await chmod(tokenFile, 0o644);
      expect(() => readAuthTokenFileStrict(tokenFile)).toThrow(/unsafe permissions/i);

      await chmod(tokenFile, 0o600);
      const linkPath = join(root, 'token-link');
      await symlink(tokenFile, linkPath);
      expect(() => readAuthTokenFileStrict(linkPath)).toThrow();
    }
  });

  it('reopens an authenticated daemon via POST /api/auth/bootstrap and handles --no-auth daemons', async () => {
    const root = await makeTempDir('ariadeck-reopen-test-');
    const fakeChrome = join(root, 'google-chrome');
    const captureFile = join(root, 'launches.log');
    const profileDir = join(root, 'browser-profile');
    const tokenFile = join(root, 'auth-token');
    const secretToken = 'a'.repeat(64);
    await writeFile(tokenFile, `${secretToken}\n`, { mode: 0o600 });

    await writeFile(
      fakeChrome,
      `#!/usr/bin/env bash
printf '%s\n' "$*" >> "${captureFile}"
`,
      { mode: 0o755 }
    );

    // Authenticated server
    const storage1 = new InMemoryStorageAdapter();
    await storage1.initialize();
    const service1 = new BoardGraphService(storage1, { deviceId: 'test-1' });
    const bootstrapStore = new BootstrapStore();
    const app1 = createHttpApp(service1, { authToken: secretToken, bootstrapStore });
    const server1 = await new Promise<Server>((resolveSrv) => {
      const s = app1.listen(0, '127.0.0.1', () => resolveSrv(s));
    });
    const port1 = (server1.address() as AddressInfo).port;

    try {
      await openExistingDaemonWindow({
        host: '127.0.0.1',
        port: port1,
        tokenFilePath: tokenFile,
        preferredBrowser: fakeChrome,
        userDataDir: profileDir,
      });

      const log1 = await waitForFileContent(captureFile, (t) => t.includes(`:${port1}/?bootstrap=`));
      expect(log1).toContain(`--app=http://127.0.0.1:${port1}/?bootstrap=`);
      expect(log1).not.toContain(secretToken);
    } finally {
      await new Promise<void>((resolveClose) => server1.close(() => resolveClose()));
    }

    // Unauthenticated (--no-auth) server
    const storage2 = new InMemoryStorageAdapter();
    await storage2.initialize();
    const service2 = new BoardGraphService(storage2, { deviceId: 'test-2' });
    const app2 = createHttpApp(service2, { authToken: null });
    const server2 = await new Promise<Server>((resolveSrv) => {
      const s = app2.listen(0, '127.0.0.1', () => resolveSrv(s));
    });
    const port2 = (server2.address() as AddressInfo).port;

    try {
      await openExistingDaemonWindow({
        host: '127.0.0.1',
        port: port2,
        tokenFilePath: join(root, 'missing-token'),
        preferredBrowser: fakeChrome,
        userDataDir: profileDir,
      });

      const log2 = await waitForFileContent(captureFile, (t) => t.includes(`:${port2}/ `));
      expect(log2).toContain(`--app=http://127.0.0.1:${port2}/`);
    } finally {
      await new Promise<void>((resolveClose) => server2.close(() => resolveClose()));
    }
  });

  it('runs full CLI daemon lifecycle: --daemon --open-app, reopen without duplicate daemon, and --quit', async () => {
    if (!existsSync(CLI_DIST)) {
      throw new Error(`Expected built CLI at ${CLI_DIST}. Run pnpm --filter @ariadeck/mcp-server build first.`);
    }

    const root = await makeTempDir('ariadeck-daemon-e2e-');
    const port = await getFreePort();
    const pidFile = join(root, 'run', 'ariadeck.pid');
    const logFile = join(root, 'cache', 'ariadeck.log');
    const dbPath = join(root, 'data', 'ariadeck.db');
    const mediaDir = join(root, 'data', 'media');
    const tokenFile = join(root, 'config', 'auth-token');
    const profileDir = join(root, 'data', 'browser-profile');
    const captureFile = join(root, 'browser-invocations.log');
    const fakeChrome = join(root, 'google-chrome');

    await writeFile(
      fakeChrome,
      `#!/usr/bin/env bash
printf '%s\n' "$*" >> "${captureFile}"
`,
      { mode: 0o755 }
    );

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ARIADECK_DB_PATH: dbPath,
      ARIADECK_MEDIA_DIR: mediaDir,
      ARIADECK_AUTH_TOKEN_FILE: tokenFile,
      ARIADECK_BROWSER_PROFILE_DIR: profileDir,
    };

    // 1. Start daemon with --open-app
    const startRes = await execFileAsync(
      process.execPath,
      [
        CLI_DIST,
        '--daemon',
        '--open-app',
        '--port',
        String(port),
        '--browser',
        fakeChrome,
        '--pid-file',
        pidFile,
        '--log-file',
        logFile,
      ],
      { env }
    );
    expect(startRes.stdout).toContain('Ariadeck daemon started');

    const daemonPid = readPidFile(pidFile);
    expect(daemonPid).toBeGreaterThan(0);
    cleanupPids.push(daemonPid!);
    expect(checkRunningDaemon(pidFile)).toEqual({ pid: daemonPid, running: true });

    // Persistent token must not be written into daemon log file
    const persistentToken = readAuthTokenFileStrict(tokenFile);
    const daemonLog = await readFile(logFile, 'utf8');
    expect(daemonLog).not.toContain(persistentToken);

    // First browser launch used a single-use bootstrap token
    const firstLaunchLog = await waitForFileContent(captureFile, (t) => t.trim().length > 0);
    const firstMatch = /--app=http:\/\/127\.0\.0\.1:\d+\/\?bootstrap=([0-9a-f]{64})/.exec(
      firstLaunchLog
    );
    expect(firstMatch).not.toBeNull();
    const firstNonce = firstMatch![1]!;
    expect(firstNonce).not.toBe(persistentToken);

    // Redeem the first bootstrap token once; replay must return 401
    const redeemRes = await fetch(`http://127.0.0.1:${port}/?bootstrap=${firstNonce}`, {
      redirect: 'manual',
    });
    expect(redeemRes.status).toBe(302);
    const replayRes = await fetch(`http://127.0.0.1:${port}/?bootstrap=${firstNonce}`, {
      redirect: 'manual',
    });
    expect(replayRes.status).toBe(401);

    // 2. Re-running --daemon --open-app reopens window without starting a duplicate daemon
    const reopenRes = await execFileAsync(
      process.execPath,
      [
        CLI_DIST,
        '--daemon',
        '--open-app',
        '--port',
        String(port),
        '--browser',
        fakeChrome,
        '--pid-file',
        pidFile,
        '--log-file',
        logFile,
      ],
      { env }
    );
    expect(reopenRes.stdout).toContain('already running');
    expect(readPidFile(pidFile)).toBe(daemonPid);

    const secondLaunchLog = await waitForFileContent(
      captureFile,
      (t) => t.trim().split('\n').length >= 2
    );
    const lines = secondLaunchLog.trim().split('\n');
    expect(lines).toHaveLength(2);
    const secondMatch = /--app=http:\/\/127\.0\.0\.1:\d+\/\?bootstrap=([0-9a-f]{64})/.exec(
      lines[1]!
    );
    expect(secondMatch).not.toBeNull();
    expect(secondMatch![1]).not.toBe(firstNonce);

    // 3. Re-running --daemon without --open-app fails with already running error
    await expect(
      execFileAsync(
        process.execPath,
        [CLI_DIST, '--daemon', '--port', String(port), '--pid-file', pidFile, '--log-file', logFile],
        { env }
      )
    ).rejects.toThrow(/already running/i);

    // 4. --quit stops daemon and removes PID file
    const quitRes = await execFileAsync(
      process.execPath,
      [CLI_DIST, '--quit', '--pid-file', pidFile],
      { env }
    );
    expect(quitRes.stdout).toContain(`Stopped Ariadeck daemon (PID: ${daemonPid})`);
    expect(readPidFile(pidFile)).toBeNull();
    expect(checkRunningDaemon(pidFile)).toEqual({ pid: 0, running: false });

    // 5. --quit when not running exits cleanly
    const quitAgainRes = await execFileAsync(
      process.execPath,
      [CLI_DIST, '--quit', '--pid-file', pidFile],
      { env }
    );
    expect(quitAgainRes.stdout).toContain('not running');
  }, 20_000);
});
