import { spawn } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  constants as fsConstants,
  fstatSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import type { Readable } from 'node:stream';
import {
  buildLaunchHostPort,
  openAppWindow,
  type LaunchResult,
  type LookPathFn,
} from './launcher.js';
import { ensurePrivateDirectory } from './userPaths.js';

export const DAEMON_CHILD_ENV_VAR = 'ARIADECK_DAEMON_CHILD';
export const DEFAULT_TERMINATE_TIMEOUT_MS = 5_000;
export const DEFAULT_DAEMON_READY_TIMEOUT_MS = 15_000;

export interface DaemonStatus {
  pid: number;
  running: boolean;
}

export interface DaemonReadyMessage {
  status: 'ready' | 'error';
  pid?: number;
  port?: number;
  message?: string;
  warning?: string;
}

export interface OpenExistingDaemonOptions {
  host: string;
  port: number;
  tokenFilePath: string;
  envAuthToken?: string;
  preferredBrowser?: string;
  userDataDir?: string;
  wmClass?: string;
  fetchImpl?: typeof fetch;
  lookPath?: LookPathFn;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

export interface SpawnDaemonOptions {
  execPath?: string;
  childArgs: string[];
  logFilePath: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

const IS_POSIX = process.platform !== 'win32';

/**
 * Writes the daemon PID to pidFilePath with owner-only permissions (0700 dir / 0600 file).
 */
export function writePidFile(pidFilePath: string, pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0) {
    throw new Error(`Invalid PID value: ${pid}`);
  }
  ensurePrivateDirectory(dirname(pidFilePath));
  writeFileSync(pidFilePath, `${pid}\n`, { encoding: 'utf8', mode: 0o600 });
  if (IS_POSIX) {
    chmodSync(pidFilePath, 0o600);
  }
}

/**
 * Reads and parses a positive integer PID from pidFilePath.
 * Returns null if the file does not exist.
 */
export function readPidFile(pidFilePath: string): number | null {
  let raw: string;
  try {
    raw = readFileSync(pidFilePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw err;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid PID in file "${pidFilePath}": "${trimmed}"`);
  }
  const pid = Number(trimmed);
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    throw new Error(`Invalid non-positive PID in file "${pidFilePath}": ${pid}`);
  }
  return pid;
}

/**
 * Removes pidFilePath if it exists.
 */
export function removePidFile(pidFilePath: string): void {
  try {
    rmSync(pidFilePath, { force: true });
  } catch {
    // Ignore cleanup errors on shutdown
  }
}

/**
 * Removes pidFilePath only if it still records expectedPid.
 */
export function removeOwnPidFile(pidFilePath: string, expectedPid: number): void {
  try {
    const recorded = readPidFile(pidFilePath);
    if (recorded === expectedPid) {
      removePidFile(pidFilePath);
    }
  } catch {
    // Ignore errors during shutdown cleanup
  }
}

/**
 * Checks whether a process with the given PID exists and is not a Linux zombie.
 */
export function isProcessRunning(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'EPERM') {
      return false;
    }
  }

  if (process.platform === 'linux') {
    try {
      const statusText = readFileSync(`/proc/${pid}/status`, 'utf8');
      for (const line of statusText.split('\n')) {
        if (line.startsWith('State:')) {
          const state = line.slice('State:'.length).trim().split(/\s+/)[0];
          if (state === 'Z' || state === 'X') {
            return false;
          }
          break;
        }
      }
    } catch {
      // Fall back to kill(0) result if /proc is inaccessible
    }
  }
  return true;
}

/**
 * Checks whether pid corresponds to a running Ariadeck server process.
 * On Linux, inspects /proc/<pid>/cmdline to guard against PID reuse.
 */
export function isAriadeckProcess(pid: number): boolean {
  if (!isProcessRunning(pid)) {
    return false;
  }

  if (process.platform === 'linux') {
    try {
      const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').toLowerCase();
      if (cmdline.length > 0) {
        return cmdline.includes('ariadeck');
      }
    } catch {
      // Fall back to isProcessRunning when /proc cannot be read
    }
  }
  return true;
}

/**
 * Reads pidFilePath and checks whether an Ariadeck daemon process is active.
 */
export function checkRunningDaemon(pidFilePath: string): DaemonStatus {
  let pid: number | null;
  try {
    pid = readPidFile(pidFilePath);
  } catch {
    return { pid: 0, running: false };
  }
  if (pid === null) {
    return { pid: 0, running: false };
  }
  return {
    pid,
    running: isAriadeckProcess(pid),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sends SIGTERM to pid, polls until exit up to timeoutMs, and falls back to SIGKILL.
 */
export async function terminateProcess(
  pid: number,
  timeoutMs = DEFAULT_TERMINATE_TIMEOUT_MS
): Promise<void> {
  if (!isProcessRunning(pid)) {
    return;
  }

  try {
    process.kill(pid, 'SIGTERM');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') {
      return;
    }
    throw new Error(`Failed to send SIGTERM to process ${pid}: ${(err as Error).message}`);
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(50);
    if (!isProcessRunning(pid)) {
      return;
    }
  }

  if (isProcessRunning(pid)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') {
        return;
      }
      throw err;
    }
    const killDeadline = Date.now() + 2_000;
    while (Date.now() < killDeadline) {
      await sleep(50);
      if (!isProcessRunning(pid)) {
        return;
      }
    }
    if (isProcessRunning(pid)) {
      throw new Error(`Process ${pid} did not terminate after SIGKILL.`);
    }
  }
}

/**
 * Strictly reads the user-private auth token file, refusing symlinks,
 * non-regular files, and overly permissive POSIX permissions (> 0600).
 */
export function readAuthTokenFileStrict(tokenFilePath: string): string {
  const trimmedPath = tokenFilePath.trim();
  if (!trimmedPath) {
    throw new Error('Auth token file path must not be empty.');
  }

  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  const fd = openSync(trimmedPath, flags);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      throw new Error(`Auth token path "${trimmedPath}" is not a regular file.`);
    }
    if (IS_POSIX && (stat.mode & 0o077) !== 0) {
      const octal = (stat.mode & 0o777).toString(8).padStart(4, '0');
      throw new Error(`Auth token file "${trimmedPath}" has unsafe permissions ${octal}.`);
    }
    const token = readFileSync(fd, 'utf8').trim();
    if (!token) {
      throw new Error(`Auth token file "${trimmedPath}" is empty.`);
    }
    return token;
  } finally {
    closeSync(fd);
  }
}

/**
 * Queries GET /api/health on a running daemon without following redirects.
 */
export async function fetchDaemonHealth(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ authRequired?: boolean } | null> {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/api/health`;
  const res = await fetchImpl(endpoint, {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(3_000),
  });
  if (!res.ok) {
    return null;
  }
  const data = (await res.json()) as { authRequired?: boolean };
  return data;
}

/**
 * Requests a single-use bootstrap token from a running daemon via
 * Bearer-authenticated POST /api/auth/bootstrap (never following redirects).
 */
export async function requestBootstrapToken(
  baseUrl: string,
  authToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/api/auth/bootstrap`;
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${authToken.trim()}`,
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(5_000),
  });
  if (res.status !== 200) {
    const body = (await res.text()).trim();
    throw new Error(`Bootstrap token request failed (${res.status}): ${body || res.statusText}`);
  }
  const payload = (await res.json()) as { bootstrap_token?: unknown };
  const nonce = typeof payload.bootstrap_token === 'string' ? payload.bootstrap_token.trim() : '';
  if (!/^[0-9a-f]{64}$/i.test(nonce)) {
    throw new Error('Bootstrap token response did not contain a valid 256-bit hex token.');
  }
  return nonce;
}

/**
 * Opens a new standalone app window against an already running Ariadeck daemon.
 */
export async function openExistingDaemonWindow(
  options: OpenExistingDaemonOptions
): Promise<LaunchResult> {
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error(`Cannot target running daemon on invalid port ${options.port}.`);
  }
  const launchHostPort = buildLaunchHostPort(options.host, options.port);
  const baseUrl = `http://${launchHostPort}`;
  const fetchImpl = options.fetchImpl ?? fetch;

  const health = await fetchDaemonHealth(baseUrl, fetchImpl);
  let targetUrl: string;
  if (health && health.authRequired === false) {
    targetUrl = `${baseUrl}/`;
  } else {
    const envToken = options.envAuthToken?.trim();
    const authToken = envToken || readAuthTokenFileStrict(options.tokenFilePath);
    const nonce = await requestBootstrapToken(baseUrl, authToken, fetchImpl);
    targetUrl = `${baseUrl}/?bootstrap=${encodeURIComponent(nonce)}`;
  }

  return openAppWindow(targetUrl, {
    preferredBrowser: options.preferredBrowser,
    userDataDir: options.userDataDir,
    wmClass: options.wmClass,
    lookPath: options.lookPath,
    platform: options.platform,
    env: options.env,
  });
}

/**
 * Writes a ready/error JSON message to FD 3 when running as a spawned daemon child.
 */
export function notifyDaemonParent(message: DaemonReadyMessage): void {
  if (process.env[DAEMON_CHILD_ENV_VAR] !== '1') {
    return;
  }
  try {
    writeSync(3, Buffer.from(`${JSON.stringify(message)}\n`, 'utf8'));
  } catch {
    // Parent pipe may already be closed
  }
  try {
    closeSync(3);
  } catch {
    // Already closed
  }
}

/**
 * Spawns a detached background daemon child process, redirecting stdout/stderr
 * to logFilePath (0600) and waiting for a synchronous ready/error handshake on FD 3.
 */
export function spawnDaemonProcess(options: SpawnDaemonOptions): Promise<DaemonReadyMessage> {
  ensurePrivateDirectory(dirname(options.logFilePath));
  const logFd = openSync(
    options.logFilePath,
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_APPEND,
    0o600
  );
  if (IS_POSIX) {
    chmodSync(options.logFilePath, 0o600);
  }

  const execPath = options.execPath ?? process.execPath;
  const timeoutMs = options.timeoutMs ?? DEFAULT_DAEMON_READY_TIMEOUT_MS;
  const childEnv: NodeJS.ProcessEnv = {
    ...(options.env ?? process.env),
    [DAEMON_CHILD_ENV_VAR]: '1',
  };

  return new Promise<DaemonReadyMessage>((resolvePromise, rejectPromise) => {
    const child = spawn(execPath, options.childArgs, {
      detached: true,
      stdio: ['ignore', logFd, logFd, 'pipe'],
      env: childEnv,
    });

    let settled = false;
    let buffer = '';
    const readyPipe = child.stdio[3] as Readable | null;

    const cleanup = () => {
      clearTimeout(timer);
      if (readyPipe && !readyPipe.destroyed) {
        readyPipe.destroy();
      }
      try {
        closeSync(logFd);
      } catch {
        // Already closed
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectPromise(err);
    };

    const succeed = (msg: DaemonReadyMessage) => {
      if (settled) return;
      settled = true;
      cleanup();
      child.unref();
      resolvePromise(msg);
    };

    const timer = setTimeout(() => {
      fail(
        new Error(
          `Timed out waiting for Ariadeck daemon to start (check log: ${options.logFilePath}).`
        )
      );
    }, timeoutMs);

    child.once('error', (err) => {
      fail(new Error(`Failed to spawn Ariadeck daemon: ${err.message}`));
    });

    child.once('exit', (code, signal) => {
      fail(
        new Error(
          `Ariadeck daemon exited before becoming ready (code=${code ?? 'null'}, signal=${signal ?? 'none'}; check log: ${options.logFilePath}).`
        )
      );
    });

    if (!readyPipe) {
      fail(new Error('Daemon ready notification pipe (FD 3) was not created.'));
      return;
    }

    readyPipe.setEncoding('utf8');
    readyPipe.on('data', (chunk: string) => {
      buffer += chunk;
      const newlineIndex = buffer.indexOf('\n');
      if (newlineIndex === -1) return;
      const line = buffer.slice(0, newlineIndex).trim();
      if (!line) return;
      try {
        const msg = JSON.parse(line) as DaemonReadyMessage;
        if (msg.status === 'ready') {
          succeed(msg);
        } else {
          fail(new Error(msg.message || `Ariadeck daemon failed to start (log: ${options.logFilePath}).`));
        }
      } catch {
        fail(new Error(`Malformed daemon startup response: ${line}`));
      }
    });

    readyPipe.on('end', () => {
      if (!settled) {
        fail(
          new Error(
            `Ariadeck daemon closed readiness channel without reporting ready (check log: ${options.logFilePath}).`
          )
        );
      }
    });
  });
}
