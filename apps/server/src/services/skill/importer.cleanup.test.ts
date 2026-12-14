// @vitest-environment node
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';

import type { LobeChatDatabase } from '@lobechat/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TempFileManager } from '@/server/utils/tempFileManager';

import { SkillImporter } from './importer';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  downloadFileToLocal: vi.fn(),
  fetchUrl: vi.fn(),
  parseZipPackage: vi.fn(),
}));
vi.mock('@lobechat/ssrf-safe-fetch', () => ({ ssrfSafeFetch: mocks.fetchUrl }));
vi.mock('@/database/models/agentSkill', () => ({
  AgentSkillModel: class {
    create = mocks.create;
    findByIdentifier = vi.fn();
    findByName = vi.fn().mockResolvedValue(undefined);
  },
}));
vi.mock('@/server/modules/GitHub', () => ({
  GitHub: class {},
  GitHubNotFoundError: class extends Error {},
  GitHubParseError: class extends Error {},
}));
vi.mock('@/server/services/file', () => ({
  FileService: class {
    downloadFileToLocal = mocks.downloadFileToLocal;
  },
}));
vi.mock('./resource', () => ({ SkillResourceService: class {} }));
vi.mock('./parser', () => ({
  SkillParser: class {
    parseZipPackage = mocks.parseZipPackage;
  },
}));

let root: string;
let manager: TempFileManager;
beforeEach(async () => {
  vi.resetAllMocks();
  root = await mkdtemp(path.join(tmpdir(), 'skill-import-cleanup-'));
  manager = new TempFileManager(path.join(path.relative(tmpdir(), root), 'zip-'));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await manager.cleanup();
  await rm(root, { force: true, recursive: true });
});

describe('SkillImporter ZIP temp file cleanup', () => {
  it.each([false, true])(
    'waits for the actual cleanup before the import settles (parse fails = %s)',
    async (fails) => {
      const bytes = Buffer.from('downloaded ZIP bytes');
      const filePath = await manager.writeTempFile(bytes, 'skill.zip');
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let entered!: () => void;
      const cleaning = new Promise<void>((resolve) => {
        entered = resolve;
      });
      mocks.downloadFileToLocal.mockResolvedValue({
        cleanup: async () => {
          entered();
          await gate;
          await manager.cleanup();
        },
        filePath,
      });
      const failure = new Error('invalid ZIP');
      if (fails) mocks.parseZipPackage.mockRejectedValue(failure);
      else {
        mocks.parseZipPackage.mockResolvedValue({
          content: 'skill content',
          manifest: { name: 'Imported skill' },
          resources: new Map(),
        });
        mocks.create.mockResolvedValue({ id: 'created' });
      }

      let settled = false;
      const result = new SkillImporter({} as LobeChatDatabase, 'owner')
        .importFromZip({ zipFileId: 'zip-id' })
        .then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        )
        .finally(() => {
          settled = true;
        });
      try {
        await cleaning;
        await setImmediate();
        expect(mocks.parseZipPackage).toHaveBeenCalledWith(bytes);
        expect(settled).toBe(false);
        expect((await stat(filePath)).isFile()).toBe(true);
      } finally {
        release();
        await result;
        await manager.cleanup();
      }

      if (fails) expect(await result).toEqual({ error: failure });
      else expect(await result).toMatchObject({ value: { status: 'created' } });
      expect(await readdir(root)).toEqual([]);
    },
  );
});

describe('catalog ZIP imports', () => {
  it.each(['', 'https://catalog.example'])(
    'reads mounted archives directly with origin "%s"',
    async (base) => {
      vi.stubEnv('APP_URL', base);
      vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
      vi.stubEnv('SKILL_ZIP_DIR', root);
      const bytes = Buffer.from('catalog archive');
      await writeFile(path.join(root, 'acme.zip'), bytes);
      mocks.parseZipPackage.mockResolvedValue({
        content: 'Local skill',
        manifest: { name: 'Acme' },
        resources: new Map(),
      });
      mocks.create.mockImplementation((input) => input);
      const importer = new SkillImporter({} as LobeChatDatabase, 'owner');
      const url = `${base}/market/skills/acme/download`;
      const result = await importer.importFromUrl(
        { url },
        { identifier: 'acme', source: 'market' },
      );

      expect(result.skill).toMatchObject({ identifier: 'acme', source: 'market' });
      expect(mocks.parseZipPackage).toHaveBeenCalledWith(bytes, { fallbackName: 'acme' });
      expect(mocks.fetchUrl).not.toHaveBeenCalled();

      await expect(
        importer.importFromUrl(
          { url: `${base}/market/skills/missing/download` },
          { identifier: 'missing', source: 'market' },
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(mocks.fetchUrl).not.toHaveBeenCalled();
    },
  );

  it('keeps user-provided URLs on the URL import path', async () => {
    const url = 'https://catalog.example/market/skills/acme/download';
    vi.stubEnv('APP_URL', 'https://catalog.example');
    mocks.fetchUrl.mockResolvedValue(new Response(null, { status: 404 }));
    const importer = new SkillImporter({} as LobeChatDatabase, 'owner');
    await expect(importer.importFromUrl({ url })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.fetchUrl).toHaveBeenCalledWith(url, expect.anything());
  });
});
