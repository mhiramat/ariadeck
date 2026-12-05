import { describe, it, expect, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '..', '..', '..', '..');
const INSTALLER_SCRIPT = join(REPO_ROOT, 'scripts', 'install-desktop.sh');

describe('Linux .desktop Launcher & Icon Installer (scripts/install-desktop.sh)', () => {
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

  it('installs and uninstalls .desktop entry and PNG/SVG icons into target XDG data dir', async () => {
    const dataDir = await makeTempDir('ariadeck-desktop-install-');
    const customBinDir = join(dataDir, 'my bin');
    await mkdir(customBinDir, { recursive: true });
    const fakeBin = join(customBinDir, 'ariadeck');
    await writeFile(fakeBin, '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });

    const installOut = await execFileAsync('bash', [
      INSTALLER_SCRIPT,
      '--data-dir',
      dataDir,
      '--bin',
      fakeBin,
    ]);
    expect(installOut.stdout).toContain('Installed Ariadeck desktop entry');

    const desktopPath = join(dataDir, 'applications', 'ariadeck.desktop');
    const pngPath = join(dataDir, 'icons', 'hicolor', '512x512', 'apps', 'ariadeck.png');
    const svgPath = join(dataDir, 'icons', 'hicolor', 'scalable', 'apps', 'ariadeck.svg');

    expect(existsSync(desktopPath)).toBe(true);
    expect(existsSync(pngPath)).toBe(true);
    expect(existsSync(svgPath)).toBe(true);

    const content = await readFile(desktopPath, 'utf8');
    expect(content).toContain('Name=Ariadeck');
    expect(content).toContain(`Exec="${fakeBin}" --daemon --open-app`);
    expect(content).toContain('StartupWMClass=chrome-127.0.0.1__-Ariadeck');
    expect(content).toContain('[Desktop Action Quit]');
    expect(content).toContain(`Exec="${fakeBin}" --quit`);

    // Uninstall removes desktop entry and icons
    const uninstallOut = await execFileAsync('bash', [
      INSTALLER_SCRIPT,
      '--data-dir',
      dataDir,
      '--uninstall',
    ]);
    expect(uninstallOut.stdout).toContain('Removed Ariadeck desktop launcher');
    expect(existsSync(desktopPath)).toBe(false);
    expect(existsSync(pngPath)).toBe(false);
    expect(existsSync(svgPath)).toBe(false);
  });

  it('applies --port, --browser, and --wm-class overrides consistently', async () => {
    const dataDir = await makeTempDir('ariadeck-desktop-opts-');
    const fakeBin = join(dataDir, 'ariadeck');
    await writeFile(fakeBin, '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });

    await execFileAsync('bash', [
      INSTALLER_SCRIPT,
      '--data-dir',
      dataDir,
      '--bin',
      fakeBin,
      '--port',
      '4567',
      '--browser',
      'chromium',
      '--wm-class',
      'chrome-localhost__-Ariadeck',
      '--quiet',
    ]);

    const desktopPath = join(dataDir, 'applications', 'ariadeck.desktop');
    const content = await readFile(desktopPath, 'utf8');
    expect(content).toContain(
      `Exec=${fakeBin} --daemon --open-app --port 4567 --browser chromium --wm-class chrome-localhost__-Ariadeck`
    );
    expect(content).toContain('StartupWMClass=chrome-localhost__-Ariadeck');
    expect(content).toContain(`Exec=${fakeBin} --quit`);
  });

  it('rejects invalid --wm-class and --port values', async () => {
    const dataDir = await makeTempDir('ariadeck-desktop-invalid-');

    await expect(
      execFileAsync('bash', [INSTALLER_SCRIPT, '--data-dir', dataDir, '--wm-class', '   '])
    ).rejects.toThrow();

    await expect(
      execFileAsync('bash', [
        INSTALLER_SCRIPT,
        '--data-dir',
        dataDir,
        '--wm-class',
        'bad\\class',
      ])
    ).rejects.toThrow();

    await expect(
      execFileAsync('bash', [INSTALLER_SCRIPT, '--data-dir', dataDir, '--port', '99999'])
    ).rejects.toThrow();

    await expect(
      execFileAsync('bash', [INSTALLER_SCRIPT, '--data-dir', dataDir, '--port', 'abc'])
    ).rejects.toThrow();
  });
});
