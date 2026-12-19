import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  parseMacUpdateManifest,
  selectMacDmgAsset,
  UnsignedMacDmgEngine,
} from '../unsignedMacDmgEngine';

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn().mockReturnValue('/mock/userData'),
    getVersion: vi.fn().mockReturnValue('1.0.11'),
    once: vi.fn(),
    quit: vi.fn(),
  },
  net: { fetch: vi.fn() },
  shell: { openPath: vi.fn().mockResolvedValue('') },
}));

vi.mock('@/utils/logger', () => ({
  createLogger: () => ({ debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}));

const tempDirs: string[] = [];

const makeTempDir = async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'panachat-mac-dmg-test-'));
  tempDirs.push(dir);
  return dir;
};

const sha512Base64 = (buf: Buffer | string) => createHash('sha512').update(buf).digest('base64');

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { force: true, recursive: true });
  }
});

const SAMPLE_MANIFEST = (
  version: string,
  arm64Sha: string,
  x64Sha: string,
  arm64Size = 16,
) => `version: ${version}
files:
  - url: Panachat-${version}-arm64-mac.zip
    sha512: zip-arm64-hash
    size: 100
  - url: Panachat-${version}-arm64.dmg
    sha512: ${arm64Sha}
    size: ${arm64Size}
  - url: Panachat-${version}-mac.zip
    sha512: zip-x64-hash
    size: 100
  - url: Panachat-${version}-x64.dmg
    sha512: ${x64Sha}
    size: 20
path: Panachat-${version}-arm64-mac.zip
sha512: zip-arm64-hash
releaseDate: '2026-12-19T08:00:00.000Z'
`;

describe('UnsignedMacDmgEngine', () => {
  it('parses merged macOS manifest and picks the matching .dmg per architecture', () => {
    const parsed = parseMacUpdateManifest(SAMPLE_MANIFEST('1.0.12', 'arm-sha', 'x64-sha'));
    expect(parsed?.version).toBe('1.0.12');
    expect(selectMacDmgAsset(parsed!.files, 'arm64')?.url).toBe('Panachat-1.0.12-arm64.dmg');
    expect(selectMacDmgAsset(parsed!.files, 'x64')?.url).toBe('Panachat-1.0.12-x64.dmg');
  });

  it('emits update-not-available when the server version is not newer', async () => {
    const cacheDir = await makeTempDir();
    const fetchImpl = vi.fn(async () => new Response(SAMPLE_MANIFEST('1.0.11', 'a', 'b')));
    const engine = new UnsignedMacDmgEngine({
      arch: 'arm64',
      cacheDir,
      currentVersion: '1.0.11',
      fetchImpl,
      updateServerUrl: 'https://chat.panafor.com/desktop-releases',
    });

    const onNotAvailable = vi.fn();
    const onAvailable = vi.fn();
    engine.on('update-not-available', onNotAvailable);
    engine.on('update-available', onAvailable);
    engine.configure('stable');

    await engine.checkForUpdates();

    expect(onNotAvailable).toHaveBeenCalledWith(expect.objectContaining({ version: '1.0.11' }));
    expect(onAvailable).not.toHaveBeenCalled();
  });

  it('downloads and verifies the .dmg silently, prunes older .dmg files, and opens it directly on quitAndInstall', async () => {
    const cacheDir = await makeTempDir();
    await writeFile(path.join(cacheDir, 'Panachat-1.0.10-arm64.dmg'), 'stale-dmg');

    const dmgBytes = Buffer.from('fake-dmg-payload-1.0.12');
    const dmgHash = sha512Base64(dmgBytes);
    const manifest = SAMPLE_MANIFEST('1.0.12', dmgHash, 'other', dmgBytes.length);

    const fetchImpl = vi.fn(async (url: string) => {
      if (url === 'https://chat.panafor.com/desktop-releases/stable/stable-mac.yml') {
        return new Response(null, { status: 404 });
      }
      if (url === 'https://chat.panafor.com/desktop-releases/stable/latest-mac.yml') {
        return new Response(manifest, { status: 200 });
      }
      if (url === 'https://chat.panafor.com/desktop-releases/stable/Panachat-1.0.12-arm64.dmg') {
        return new Response(dmgBytes, {
          headers: { 'content-length': String(dmgBytes.length) },
          status: 200,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const openPath = vi.fn().mockResolvedValue('');
    const quitApp = vi.fn();
    const engine = new UnsignedMacDmgEngine({
      arch: 'arm64',
      cacheDir,
      currentVersion: '1.0.11',
      fetchImpl,
      openPath,
      quitApp,
      updateServerUrl: 'https://chat.panafor.com/desktop-releases',
    });

    const onAvailable = vi.fn();
    const onDownloaded = vi.fn();
    engine.on('update-available', onAvailable);
    engine.on('update-downloaded', onDownloaded);
    engine.configure('stable');

    await engine.checkForUpdates();
    expect(onAvailable).toHaveBeenCalledWith(expect.objectContaining({ version: '1.0.12' }));

    await engine.downloadUpdate();
    expect(onDownloaded).toHaveBeenCalledWith(expect.objectContaining({ version: '1.0.12' }));
    expect(await readdir(cacheDir)).toEqual(['Panachat-1.0.12-arm64.dmg']);

    engine.quitAndInstall();
    await vi.waitFor(() => expect(quitApp).toHaveBeenCalledTimes(1));
    expect(openPath).toHaveBeenCalledWith(path.join(cacheDir, 'Panachat-1.0.12-arm64.dmg'));
  });

  it('rejects a corrupted .dmg whose SHA-512 does not match the manifest', async () => {
    const cacheDir = await makeTempDir();
    const manifest = SAMPLE_MANIFEST('1.0.12', sha512Base64('expected-bytes'), 'other');

    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('stable-mac.yml')) return new Response(manifest, { status: 200 });
      return new Response(Buffer.from('corrupted-bytes'), { status: 200 });
    });

    const engine = new UnsignedMacDmgEngine({
      arch: 'arm64',
      cacheDir,
      currentVersion: '1.0.11',
      fetchImpl,
      updateServerUrl: 'https://chat.panafor.com/desktop-releases',
    });

    const onError = vi.fn();
    const onDownloaded = vi.fn();
    engine.on('error', onError);
    engine.on('update-downloaded', onDownloaded);
    engine.configure('stable');

    await engine.checkForUpdates();
    await expect(engine.downloadUpdate()).rejects.toThrow(/SHA-512 mismatch/);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onDownloaded).not.toHaveBeenCalled();
    expect(await readdir(cacheDir)).toEqual([]);
  });
});
