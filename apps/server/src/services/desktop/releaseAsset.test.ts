import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  getDesktopReleaseResponse,
  parseByteRange,
  resolveDesktopReleaseFile,
} from './releaseAsset';

const tempDirs: string[] = [];

const makeTempDir = async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'panachat-desktop-releases-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { force: true, recursive: true });
  }
});

describe('desktop releaseAsset', () => {
  describe('parseByteRange', () => {
    it('returns null when no range header is present', () => {
      expect(parseByteRange(null, 100)).toBeNull();
    });

    it('parses explicit, open-ended, and suffix byte ranges', () => {
      expect(parseByteRange('bytes=0-9', 100)).toEqual({ end: 9, start: 0 });
      expect(parseByteRange('bytes=50-', 100)).toEqual({ end: 99, start: 50 });
      expect(parseByteRange('bytes=-20', 100)).toEqual({ end: 99, start: 80 });
      expect(parseByteRange('bytes=90-500', 100)).toEqual({ end: 99, start: 90 });
    });

    it('rejects out-of-bounds or malformed byte ranges', () => {
      expect(parseByteRange('bytes=100-110', 100)).toBe('unsatisfiable');
      expect(parseByteRange('bytes=20-10', 100)).toBe('unsatisfiable');
      expect(parseByteRange('bytes=-', 100)).toBe('unsatisfiable');
      expect(parseByteRange('bytes=abc-def', 100)).toBe('unsatisfiable');
    });
  });

  describe('resolveDesktopReleaseFile', () => {
    it('resolves files through an internal channel symlink (atomic release swap)', async () => {
      const root = await makeTempDir();
      const releaseDir = path.join(root, 'releases', '1.0.12');
      await mkdir(releaseDir, { recursive: true });
      await writeFile(path.join(releaseDir, 'stable.yml'), 'version: 1.0.12\n');
      await symlink(path.join('releases', '1.0.12'), path.join(root, 'stable'));

      const resolved = await resolveDesktopReleaseFile('stable', 'stable.yml', root);
      expect(resolved).toEqual({
        filePath: path.join(releaseDir, 'stable.yml'),
        size: 'version: 1.0.12\n'.length,
      });
    });

    it('rejects invalid channels, traversal attempts, and symlinks escaping the release root', async () => {
      const root = await makeTempDir();
      const outside = await makeTempDir();
      await writeFile(path.join(outside, 'secret.yml'), 'secret: true\n');
      await mkdir(path.join(root, 'stable'), { recursive: true });
      await symlink(path.join(outside, 'secret.yml'), path.join(root, 'stable', 'stable.yml'));

      expect(await resolveDesktopReleaseFile('../etc', 'stable.yml', root)).toBeUndefined();
      expect(await resolveDesktopReleaseFile('stable', '../secret.yml', root)).toBeUndefined();
      expect(await resolveDesktopReleaseFile('stable', '.env', root)).toBeUndefined();
      expect(await resolveDesktopReleaseFile('stable', 'notes.txt', root)).toBeUndefined();
      expect(await resolveDesktopReleaseFile('stable', 'stable.yml', root)).toBeUndefined();
    });
  });

  describe('getDesktopReleaseResponse', () => {
    it('serves YAML manifests with no-cache headers and supports HEAD', async () => {
      const root = await makeTempDir();
      await mkdir(path.join(root, 'stable'), { recursive: true });
      const body = 'version: 1.0.12\npath: Panachat-1.0.12-setup.exe\n';
      await writeFile(path.join(root, 'stable', 'stable.yml'), body);

      const getRes = await getDesktopReleaseResponse(
        new Request('https://chat.panafor.com/desktop-releases/stable/stable.yml'),
        'stable',
        'stable.yml',
        root,
      );
      expect(getRes.status).toBe(200);
      expect(getRes.headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate');
      expect(getRes.headers.get('content-type')).toBe('text/yaml; charset=utf-8');
      expect(await getRes.text()).toBe(body);

      const headRes = await getDesktopReleaseResponse(
        new Request('https://chat.panafor.com/desktop-releases/stable/stable.yml', {
          method: 'HEAD',
        }),
        'stable',
        'stable.yml',
        root,
      );
      expect(headRes.status).toBe(200);
      expect(headRes.headers.get('content-length')).toBe(String(body.length));
      expect(await headRes.text()).toBe('');
    });

    it('streams installer binaries with 206 Partial Content for Range requests and 416 when unsatisfiable', async () => {
      const root = await makeTempDir();
      await mkdir(path.join(root, 'stable'), { recursive: true });
      await writeFile(path.join(root, 'stable', 'Panachat-1.0.12-setup.exe'), '0123456789abcdef');

      const partial = await getDesktopReleaseResponse(
        new Request('https://chat.panafor.com/desktop-releases/stable/Panachat-1.0.12-setup.exe', {
          headers: { Range: 'bytes=4-9' },
        }),
        'stable',
        'Panachat-1.0.12-setup.exe',
        root,
      );
      expect(partial.status).toBe(206);
      expect(partial.headers.get('content-range')).toBe('bytes 4-9/16');
      expect(partial.headers.get('content-length')).toBe('6');
      expect(partial.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(await partial.text()).toBe('456789');

      const invalid = await getDesktopReleaseResponse(
        new Request('https://chat.panafor.com/desktop-releases/stable/Panachat-1.0.12-setup.exe', {
          headers: { Range: 'bytes=100-200' },
        }),
        'stable',
        'Panachat-1.0.12-setup.exe',
        root,
      );
      expect(invalid.status).toBe(416);
      expect(invalid.headers.get('content-range')).toBe('bytes */16');
    });

    it('returns 404 when a release file is missing', async () => {
      const root = await makeTempDir();
      const res = await getDesktopReleaseResponse(
        new Request('https://chat.panafor.com/desktop-releases/stable/stable.yml'),
        'stable',
        'stable.yml',
        root,
      );
      expect(res.status).toBe(404);
    });
  });
});
