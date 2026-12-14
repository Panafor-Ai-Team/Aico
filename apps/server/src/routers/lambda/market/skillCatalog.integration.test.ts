// @vitest-environment node
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createPGlite } from '@/database/core/pgliteSnapshot';
import type { LobeChatDatabase } from '@/database/type';
import { MarketService } from '@/server/services/market';
import { searchSkills } from '@/server/services/market/skillCatalog';
import { SkillSorts } from '@/types/discover';

import { skillRouter } from './skill';

const upstream = vi.hoisted(() => ({
  getCategories: vi.fn(),
  getComments: vi.fn(),
  getDownloadUrl: vi.fn(),
  getRatingDistribution: vi.fn(),
  getSkillDetail: vi.fn(),
  getSkillList: vi.fn(),
}));

vi.mock('@lobehub/market-sdk', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  MarketSDK: vi.fn(function () {
    return { marketSkills: upstream };
  }),
}));
vi.mock('@/libs/trpc/lambda/middleware', () => ({
  marketUserInfo: (opts: any) => opts.next(),
  serverDatabase: (opts: any) => opts.next({ ctx: { serverDB: db } }),
}));

let client: ReturnType<typeof createPGlite>;
let db: LobeChatDatabase;
const caller = skillRouter.createCaller({} as any);

beforeAll(async () => {
  client = createPGlite();
  db = drizzle({ client }) as unknown as LobeChatDatabase;
  await client.exec(`
    CREATE TABLE skill_catalog (
      identifier text PRIMARY KEY, name text, description text, category text, content text,
      repo text, stars integer, installs integer, version text, updated_at text,
      manifest jsonb, resources jsonb, author jsonb, github jsonb
    );
    INSERT INTO skill_catalog (identifier, name, description, category, installs, content) VALUES
      ('git', 'Git', 'Review changes', 'devops-cloud', 5, '# Git'),
      ('deploy', 'Deploy', 'Cloud release', 'devops-cloud', 15, '# Deploy'),
      ('notes', 'Notes', 'Meeting notes', 'productivity-tasks', 50, '# Notes');
  `);
});
beforeEach(() => {
  for (const method of Object.values(upstream)) method.mockReset();
});
afterAll(async () => client.close());

describe('self-hosted skill marketplace', () => {
  it('loads the category counts and paginates within a category without contacting Market', async () => {
    expect(await caller.getSkillCategories()).toEqual([
      { category: 'devops-cloud', count: 2 },
      { category: 'productivity-tasks', count: 1 },
    ]);
    const params = { category: 'devops-cloud', pageSize: 1, sort: SkillSorts.InstallCount };
    expect(await caller.getSkillList({ ...params, page: 3 })).toMatchObject({
      items: [],
      totalCount: 2,
      totalPages: 2,
    });
    await expect(caller.getSkillList({ ...params, page: 1.5 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(caller.getSkillList({ ...params, pageSize: 1.5 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    expect(await caller.getSkillList(params)).toMatchObject({
      items: [{ identifier: 'deploy' }],
      totalCount: 2,
      totalPages: 2,
    });
    expect(await caller.getSkillList({ ...params, page: 2 })).toMatchObject({
      items: [{ identifier: 'git' }],
      totalCount: 2,
    });
    expect(upstream.getCategories).not.toHaveBeenCalled();
    expect(upstream.getSkillList).not.toHaveBeenCalled();
  });

  it('uses a stable default for unsupported sort arguments from the agent skill tool', async () => {
    const result = await searchSkills(db, { order: 'newest' as 'asc', sort: 'constructor' });
    expect(result.items.map((item) => item.identifier)).toEqual(['notes', 'deploy', 'git']);
    expect(await caller.getSkillList({ category: 'all' })).toMatchObject({ totalCount: 3 });
  });

  it('matches counts to the search even without the optional BM25 extension', async () => {
    const q = ' meeting ';
    expect(await caller.getSkillCategories({ q })).toEqual([
      { category: 'productivity-tasks', count: 1 },
    ]);
    expect(await caller.getSkillList({ q, sort: SkillSorts.Relevance })).toMatchObject({
      items: [{ identifier: 'notes' }],
      totalCount: 1,
    });
    expect(await caller.getSkillCategories({ q: '%' })).toEqual([]);
    expect(await caller.getSkillList({ category: 'devops-cloud', q })).toMatchObject({
      items: [],
      totalCount: 0,
    });
    expect(upstream.getCategories).not.toHaveBeenCalled();
    expect(upstream.getSkillList).not.toHaveBeenCalled();
  });

  it('keeps details, downloads and review panels local, including a missing skill', async () => {
    const input = { identifier: 'git' };
    const market = new MarketService({ db });
    await expect(market.getSkillDownloadUrl(input.identifier)).resolves.toMatch(
      /\/market\/skills\/git\/download$/,
    );
    expect(await caller.getSkillDetail(input)).toMatchObject({
      content: '# Git',
      downloadUrl: expect.stringMatching(/\/market\/skills\/git\/download$/),
    });
    await expect(caller.getSkillDetail({ identifier: 'unknown' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await caller.getSkillComments(input)).toMatchObject({ items: [], totalCount: 0 });
    expect(await caller.getSkillRatingDistribution(input)).toMatchObject({ totalCount: 0 });
    for (const method of Object.values(upstream)) expect(method).not.toHaveBeenCalled();
  });

  it.each(['missing', 'empty'])(
    'uses the remote archive for details and direct installs with a %s catalog',
    async (state) => {
      const identifier = 'pdf-summarizer';
      const version = '1.2.0';
      const archive = 'https://market.example/skills/pdf-summarizer/download';
      const market = new MarketService({ db });
      upstream.getSkillList.mockResolvedValue({ items: [{ identifier }], totalCount: 1 });
      upstream.getSkillDetail.mockResolvedValue({ identifier, name: 'PDF Summarizer' });
      upstream.getDownloadUrl.mockImplementation((_id, pin) =>
        pin ? `${archive}?version=${pin}` : archive,
      );
      await client.exec('ALTER TABLE skill_catalog RENAME TO saved_catalog');
      try {
        if (state === 'empty') await client.exec('CREATE TABLE skill_catalog (LIKE saved_catalog)');

        const list = await caller.getSkillList({ q: 'PDF' });
        const item = list.items[0];
        expect(item.identifier).toBe(identifier);
        await expect(caller.getSkillDetail({ identifier, version })).resolves.toMatchObject({
          downloadUrl: `${archive}?version=${version}`,
          identifier,
        });
        // Installation is a separate request and can start directly from a list row.
        expect(await market.getSkillDownloadUrl(item.identifier)).toBe(archive);
        expect(upstream.getSkillDetail).toHaveBeenCalledTimes(1);
      } finally {
        await client.exec(
          'DROP TABLE IF EXISTS skill_catalog; ALTER TABLE saved_catalog RENAME TO skill_catalog',
        );
      }

      // A later import should see the newly seeded catalog immediately.
      expect(await market.getSkillDownloadUrl('git')).toMatch(/\/market\/skills\/git\/download$/);
    },
  );

  it('does not switch an install to Market on a transient database failure', async () => {
    const market = new MarketService({ db });
    const execute = vi.spyOn(db, 'execute').mockRejectedValueOnce(new Error('Database busy'));
    try {
      await expect(market.getSkillDownloadUrl('git')).rejects.toThrow('Database busy');
      expect(upstream.getDownloadUrl).not.toHaveBeenCalled();
    } finally {
      execute.mockRestore();
    }
  });

  it('falls back with a timeout only for a missing or empty catalog', async () => {
    upstream.getCategories.mockResolvedValue([{ category: 'remote', count: 1 }]);
    upstream.getSkillList.mockResolvedValue({ items: [], totalCount: 0 });
    await client.exec('ALTER TABLE skill_catalog RENAME TO saved_catalog');
    try {
      expect(await caller.getSkillCategories({ q: 'git' })).toEqual([
        { category: 'remote', count: 1 },
      ]);
      expect(upstream.getCategories).toHaveBeenCalledWith(
        { q: 'git' },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      await client.exec('CREATE TABLE skill_catalog (LIKE saved_catalog)');
      await caller.getSkillList({ page: 2 });
      expect(upstream.getSkillList).toHaveBeenCalledWith(
        { page: 2 },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    } finally {
      await client.exec(
        'DROP TABLE IF EXISTS skill_catalog; ALTER TABLE saved_catalog RENAME TO skill_catalog',
      );
    }
  });

  it('surfaces a local database failure for retry without waiting for a second service', async () => {
    const execute = vi.spyOn(db, 'execute').mockRejectedValueOnce(new Error('Database busy'));
    try {
      await expect(caller.getSkillCategories()).rejects.toMatchObject({
        code: 'INTERNAL_SERVER_ERROR',
      });
      expect(upstream.getCategories).not.toHaveBeenCalled();
    } finally {
      execute.mockRestore();
    }
  });
});
