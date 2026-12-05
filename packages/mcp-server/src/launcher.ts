import { spawn, type SpawnOptions } from 'node:child_process';
import {
  accessSync,
  chmodSync,
  constants as fsConstants,
  lstatSync,
  mkdirSync,
  statSync,
} from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';

export const DESKTOP_ENTRY_NAME = 'ariadeck.desktop';
export const DEFAULT_BROWSER_PROFILE_NAME = 'Ariadeck';
export const DEFAULT_APP_WM_CLASS = `chrome-127.0.0.1__-${DEFAULT_BROWSER_PROFILE_NAME}`;

/**
 * Priority-ordered list of Chromium-family browsers supporting standalone --app mode.
 */
export const CHROMIUM_CANDIDATES = [
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
  'brave-browser',
  'microsoft-edge',
  'microsoft-edge-stable',
] as const;

export type LookPathFn = (command: string) => string | null;

export interface ResolvedBrowser {
  bin: string;
  isChromium: boolean;
}

export interface BuildBrowserArgsOptions {
  userDataDir?: string;
  profileDirectory?: string;
  wmClass?: string;
}

export interface OpenAppWindowOptions {
  preferredBrowser?: string;
  userDataDir?: string;
  profileDirectory?: string;
  wmClass?: string;
  lookPath?: LookPathFn;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

export interface LaunchResult {
  bin: string;
  args: string[];
  isChromium: boolean;
}

const IS_POSIX = process.platform !== 'win32';

/**
 * Checks whether a command name or path refers to a Chromium-family browser.
 */
export function isChromiumBinary(command: string): boolean {
  const base = basename(command.trim()).toLowerCase();
  if (!base) return false;
  if ((CHROMIUM_CANDIDATES as readonly string[]).includes(base)) {
    return true;
  }
  return base.includes('chrome') || base.includes('chromium');
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) return false;
    accessSync(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves a command name or explicit path to an executable file on disk.
 */
export function findExecutableInPath(
  command: string,
  envPath: string | undefined = process.env.PATH
): string | null {
  const trimmed = command.trim();
  if (!trimmed) return null;

  if (trimmed.includes('/') || isAbsolute(trimmed)) {
    const candidate = resolve(trimmed);
    return isExecutableFile(candidate) ? candidate : null;
  }

  const dirs = (envPath ?? '').split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = join(dir, trimmed);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Resolves the browser binary to use for standalone --open-app launching.
 * Falls back to xdg-open (Linux) or open (macOS) when no Chromium browser is found.
 */
export function resolveBrowser(
  preferred?: string,
  lookPath: LookPathFn = findExecutableInPath,
  platform: NodeJS.Platform = process.platform
): ResolvedBrowser {
  const trimmed = preferred?.trim() ?? '';
  if (trimmed) {
    const resolved = lookPath(trimmed);
    if (!resolved) {
      throw new Error(`Configured browser "${trimmed}" was not found in PATH.`);
    }
    return {
      bin: resolved,
      isChromium: isChromiumBinary(trimmed),
    };
  }

  for (const candidate of CHROMIUM_CANDIDATES) {
    const resolved = lookPath(candidate);
    if (resolved) {
      return { bin: resolved, isChromium: true };
    }
  }

  const fallbackCmd = platform === 'darwin' ? 'open' : 'xdg-open';
  const fallbackBin = lookPath(fallbackCmd);
  if (fallbackBin) {
    return { bin: fallbackBin, isChromium: false };
  }

  throw new Error(`No supported Chromium browser or ${fallbackCmd} found in PATH.`);
}

/**
 * Ensures the isolated Chromium profile directory exists with owner-only (0700)
 * permissions and rejects symlinks or non-directory targets.
 */
export function ensureBrowserProfileDir(profileDir: string): string {
  const trimmed = profileDir.trim();
  if (!trimmed) {
    throw new Error('Browser profile directory path must not be empty.');
  }
  const cleaned = resolve(trimmed);
  if (cleaned === dirname(cleaned)) {
    throw new Error(`Invalid browser profile directory "${profileDir}".`);
  }

  const parent = dirname(cleaned);
  mkdirSync(parent, { recursive: true, mode: 0o700 });

  try {
    mkdirSync(cleaned, { mode: 0o700 });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'EEXIST') {
      throw err;
    }
  }

  const stat = lstatSync(cleaned);
  if (stat.isSymbolicLink()) {
    throw new Error(`Browser profile path "${cleaned}" must not be a symlink.`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Browser profile path "${cleaned}" exists and is not a directory.`);
  }
  if (IS_POSIX && (stat.mode & 0o077) !== 0) {
    chmodSync(cleaned, 0o700);
  }
  return cleaned;
}

/**
 * Builds command-line arguments for launching a standalone browser app window.
 */
export function buildBrowserArgs(
  targetUrl: string,
  isChromium: boolean,
  options: BuildBrowserArgsOptions = {}
): string[] {
  if (!isChromium) {
    return [targetUrl];
  }
  const wmClass = options.wmClass?.trim() || DEFAULT_APP_WM_CLASS;
  const args = [`--app=${targetUrl}`, `--class=${wmClass}`];
  const userDataDir = options.userDataDir?.trim();
  if (userDataDir) {
    const profileDirectory = options.profileDirectory?.trim() || DEFAULT_BROWSER_PROFILE_NAME;
    args.push(
      `--user-data-dir=${userDataDir}`,
      `--profile-directory=${profileDirectory}`,
      '--no-first-run',
      '--no-default-browser-check'
    );
  }
  return args;
}

/**
 * Normalizes a server bind host and port into a browser-connectable host:port pair.
 */
export function buildLaunchHostPort(host: string, port: number): string {
  const trimmed = host.trim();
  if (!trimmed || trimmed === '0.0.0.0') {
    return `127.0.0.1:${port}`;
  }
  if (trimmed === '::' || trimmed === '[::]') {
    return `[::1]:${port}`;
  }
  if (trimmed.includes(':') && !trimmed.startsWith('[')) {
    return `[${trimmed}]:${port}`;
  }
  return `${trimmed}:${port}`;
}

function validateHttpUrl(targetUrl: string): string {
  const trimmed = targetUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Target URL must be a valid http or https URL.');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.host) {
    throw new Error('Target URL must be a valid http or https URL.');
  }
  return trimmed;
}

function spawnDetached(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise<void>((resolveSpawn, rejectSpawn) => {
    const spawnOptions: SpawnOptions = {
      detached: true,
      stdio: 'ignore',
      env,
    };
    const child = spawn(bin, args, spawnOptions);
    let settled = false;
    child.once('error', (err) => {
      if (!settled) {
        settled = true;
        rejectSpawn(new Error(`Failed to launch browser "${bin}": ${err.message}`));
      }
    });
    child.once('spawn', () => {
      if (!settled) {
        settled = true;
        child.unref();
        resolveSpawn();
      }
    });
  });
}

/**
 * Launches targetUrl in a standalone chromeless browser app window.
 */
export async function openAppWindow(
  targetUrl: string,
  options: OpenAppWindowOptions = {}
): Promise<LaunchResult> {
  const validUrl = validateHttpUrl(targetUrl);
  const { bin, isChromium } = resolveBrowser(
    options.preferredBrowser,
    options.lookPath,
    options.platform
  );

  let profileDir = '';
  if (isChromium && options.userDataDir?.trim()) {
    profileDir = ensureBrowserProfileDir(options.userDataDir);
  }

  const args = buildBrowserArgs(validUrl, isChromium, {
    userDataDir: profileDir || undefined,
    profileDirectory: options.profileDirectory,
    wmClass: options.wmClass,
  });

  const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env) };
  if (isChromium) {
    env.CHROME_DESKTOP = DESKTOP_ENTRY_NAME;
  }

  await spawnDetached(bin, args, env);
  return { bin, args, isChromium };
}

/**
 * Opens targetUrl in the user's default browser tab via xdg-open (Linux) or open (macOS).
 */
export async function openDefaultBrowser(
  targetUrl: string,
  options: {
    lookPath?: LookPathFn;
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
  } = {}
): Promise<LaunchResult | null> {
  const validUrl = validateHttpUrl(targetUrl);
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  if (platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY) {
    return null;
  }
  const cmd = platform === 'darwin' ? 'open' : 'xdg-open';
  const lookPath = options.lookPath ?? findExecutableInPath;
  const bin = lookPath(cmd);
  if (!bin) {
    return null;
  }
  const args = [validUrl];
  await spawnDetached(bin, args, env);
  return { bin, args, isChromium: false };
}
