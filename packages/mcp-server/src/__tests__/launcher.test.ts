import { describe, it, expect, afterEach } from 'vitest';
import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildBrowserArgs,
  buildLaunchHostPort,
  DEFAULT_APP_WM_CLASS,
  DEFAULT_BROWSER_PROFILE_NAME,
  DESKTOP_ENTRY_NAME,
  ensureBrowserProfileDir,
  isChromiumBinary,
  openAppWindow,
  resolveBrowser,
} from '../launcher.js';

describe('Standalone Browser App Launcher', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('classifies Chromium-family binaries accurately', () => {
    expect(isChromiumBinary('google-chrome')).toBe(true);
    expect(isChromiumBinary('/usr/bin/chromium-browser')).toBe(true);
    expect(isChromiumBinary('brave-browser')).toBe(true);
    expect(isChromiumBinary('microsoft-edge-stable')).toBe(true);
    expect(isChromiumBinary('/opt/custom/my-chromium')).toBe(true);
    expect(isChromiumBinary('firefox')).toBe(false);
    expect(isChromiumBinary('xdg-open')).toBe(false);
    expect(isChromiumBinary('')).toBe(false);
  });

  it('resolves browsers in priority order and supports explicit overrides and fallbacks', () => {
    const mockPath = (available: Record<string, string>) => (cmd: string) =>
      available[cmd] ?? null;

    // Priority order picks google-chrome before chromium
    expect(
      resolveBrowser(
        undefined,
        mockPath({
          chromium: '/usr/bin/chromium',
          'google-chrome': '/usr/bin/google-chrome',
        }),
        'linux'
      )
    ).toEqual({ bin: '/usr/bin/google-chrome', isChromium: true });

    // Explicit Chromium override
    expect(
      resolveBrowser('/usr/bin/chromium', mockPath({ '/usr/bin/chromium': '/usr/bin/chromium' }))
    ).toEqual({ bin: '/usr/bin/chromium', isChromium: true });

    // Explicit non-Chromium override
    expect(
      resolveBrowser('firefox', mockPath({ firefox: '/usr/bin/firefox' }))
    ).toEqual({ bin: '/usr/bin/firefox', isChromium: false });

    // Missing explicit override throws
    expect(() => resolveBrowser('missing-browser', mockPath({}))).toThrow(
      /not found in PATH/i
    );

    // Fallback to xdg-open on Linux when no Chromium browser exists
    expect(
      resolveBrowser(undefined, mockPath({ 'xdg-open': '/usr/bin/xdg-open' }), 'linux')
    ).toEqual({ bin: '/usr/bin/xdg-open', isChromium: false });

    // Error when neither Chromium nor fallback exists
    expect(() => resolveBrowser(undefined, mockPath({}), 'linux')).toThrow(
      /No supported Chromium browser/i
    );
  });

  it('builds Chromium --app arguments with isolated profile and Wayland-safe WMClass', () => {
    const url = 'http://127.0.0.1:3456/?bootstrap=abc';
    expect(buildBrowserArgs(url, false, { userDataDir: '/tmp/profile' })).toEqual([url]);

    expect(buildBrowserArgs(url, true, { userDataDir: '/tmp/ariadeck-profile' })).toEqual([
      `--app=${url}`,
      `--class=${DEFAULT_APP_WM_CLASS}`,
      '--user-data-dir=/tmp/ariadeck-profile',
      `--profile-directory=${DEFAULT_BROWSER_PROFILE_NAME}`,
      '--no-first-run',
      '--no-default-browser-check',
    ]);

    expect(
      buildBrowserArgs(url, true, {
        userDataDir: '/tmp/ariadeck-profile',
        profileDirectory: 'Custom',
        wmClass: 'chrome-localhost__-Custom',
      })
    ).toEqual([
      `--app=${url}`,
      '--class=chrome-localhost__-Custom',
      '--user-data-dir=/tmp/ariadeck-profile',
      '--profile-directory=Custom',
      '--no-first-run',
      '--no-default-browser-check',
    ]);
  });

  it('normalizes wildcard bind hosts for browser launching', () => {
    expect(buildLaunchHostPort('127.0.0.1', 3456)).toBe('127.0.0.1:3456');
    expect(buildLaunchHostPort('0.0.0.0', 3456)).toBe('127.0.0.1:3456');
    expect(buildLaunchHostPort('::', 3456)).toBe('[::1]:3456');
    expect(buildLaunchHostPort('::1', 3456)).toBe('[::1]:3456');
    expect(buildLaunchHostPort('[::1]', 3456)).toBe('[::1]:3456');
  });

  it('creates 0700 isolated browser profile directories and rejects symlinks/files', async () => {
    const root = await makeTempDir('ariadeck-profile-test-');
    const profileDir = join(root, 'nested', 'browser-profile');

    const created = ensureBrowserProfileDir(profileDir);
    expect(created).toBe(profileDir);
    if (process.platform !== 'win32') {
      const mode = (await stat(created)).mode & 0o777;
      expect(mode).toBe(0o700);

      // Tightens overly permissive existing directory back to 0700
      await chmod(created, 0o755);
      ensureBrowserProfileDir(created);
      const tightened = (await stat(created)).mode & 0o777;
      expect(tightened).toBe(0o700);
    }

    // Rejects regular files
    const filePath = join(root, 'not-a-dir');
    await writeFile(filePath, 'hello');
    expect(() => ensureBrowserProfileDir(filePath)).toThrow(/not a directory/i);

    // Rejects symlinks
    const linkPath = join(root, 'symlink-profile');
    await symlink(profileDir, linkPath);
    expect(() => ensureBrowserProfileDir(linkPath)).toThrow(/must not be a symlink/i);
  });

  it('spawns detached Chromium command with CHROME_DESKTOP env and isolated profile', async () => {
    const root = await makeTempDir('ariadeck-spawn-test-');
    const fakeChrome = join(root, 'google-chrome');
    const captureFile = join(root, 'captured.txt');
    const profileDir = join(root, 'browser-profile');

    await writeFile(
      fakeChrome,
      `#!/usr/bin/env bash
printf 'CHROME_DESKTOP=%s\n' "\${CHROME_DESKTOP:-}" > "${captureFile}"
for arg in "$@"; do
  printf 'ARG=%s\n' "$arg" >> "${captureFile}"
done
`,
      { mode: 0o755 }
    );

    const url = 'http://127.0.0.1:3456/?bootstrap=deadbeef';
    const result = await openAppWindow(url, {
      preferredBrowser: fakeChrome,
      userDataDir: profileDir,
    });
    expect(result.isChromium).toBe(true);
    expect(result.bin).toBe(fakeChrome);

    // Wait briefly for detached helper script to flush captured output
    let output = '';
    for (let i = 0; i < 40; i++) {
      try {
        output = await readFile(captureFile, 'utf8');
        if (output.includes('--no-default-browser-check')) break;
      } catch {
        // Not written yet
      }
      await new Promise((r) => setTimeout(r, 25));
    }

    expect(output).toContain(`CHROME_DESKTOP=${DESKTOP_ENTRY_NAME}`);
    expect(output).toContain(`ARG=--app=${url}`);
    expect(output).toContain(`ARG=--class=${DEFAULT_APP_WM_CLASS}`);
    expect(output).toContain(`ARG=--user-data-dir=${profileDir}`);
    expect(output).toContain(`ARG=--profile-directory=${DEFAULT_BROWSER_PROFILE_NAME}`);
    expect(output).toContain('ARG=--no-first-run');
    expect(output).toContain('ARG=--no-default-browser-check');
  });

  it('rejects non-http(s) URLs before launching any browser', async () => {
    await expect(openAppWindow('javascript:alert(1)')).rejects.toThrow(/valid http or https URL/i);
    await expect(openAppWindow('file:///etc/passwd')).rejects.toThrow(/valid http or https URL/i);
  });
});
