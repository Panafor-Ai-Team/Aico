import { type LobeChatDatabase } from '@lobechat/database';
import {
  type MarketSkillCategory,
  type MarketSkillDetail,
  type MarketSkillListItem,
  type MarketSkillListResponse,
} from '@lobehub/market-sdk';
import { sql } from 'drizzle-orm';

/**
 * Reads the self-hosted skill catalog (`skill_catalog`, filled by
 * aico-skills/tools/to_postgres.py) so the market UI works without
 * market.lobehub.com. Comments and ratings have no catalog equivalent and are
 * served locally as empty/zero values; the ZIP download is in skillZip.ts.
 */

export interface SkillCatalogQuery {
  category?: string;
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  q?: string;
  sort?: string;
}

/** Table missing or not seeded yet: the caller should serve from upstream instead. */
export class CatalogUnavailableError extends Error {
  constructor(reason: string) {
    super(`skill_catalog unavailable: ${reason}`);
    this.name = 'CatalogUnavailableError';
  }
}

// Drizzle wraps the PostgreSQL error in `cause`. Only an undefined table
// (42P01) or an unseeded catalog permits the remote fallback.
export const isCatalogUnavailable = (error: unknown): boolean => {
  if (error instanceof CatalogUnavailableError) return true;
  const cause = error instanceof Error ? error.cause : undefined;
  return [error, cause].some(
    (value) =>
      typeof value === 'object' && value !== null && 'code' in value && value.code === '42P01',
  );
};

type CatalogRow = {
  author: { name?: string; url?: string } | null;
  category: string | null;
  content: string;
  description: string | null;
  github: Record<string, any> | null;
  identifier: string;
  installs: number | null;
  manifest: Record<string, any> | null;
  name: string | null;
  repo: string | null;
  resources: Record<string, any> | null;
  stars: number | null;
  total?: number;
  updated_at: string | null;
  version: string | null;
};

const LIST_COLUMNS =
  'identifier, name, description, category, repo, stars, installs, version, updated_at, author, github';
const DETAIL_COLUMNS = `${LIST_COLUMNS}, content, manifest, resources`;

/** Sort fields accepted by the market UI (`SkillSorts`). */
const ORDER_COLUMNS: Record<string, { column: string; dir: 'asc' | 'desc' }> = {
  createdAt: { column: 'updated_at', dir: 'desc' },
  installCount: { column: 'installs', dir: 'desc' },
  name: { column: 'name', dir: 'asc' },
  stars: { column: 'stars', dir: 'desc' },
  updatedAt: { column: 'updated_at', dir: 'desc' },
};

export const toListItem = (row: CatalogRow): MarketSkillListItem => ({
  author: row.author?.name,
  category: row.category ?? undefined,
  commentCount: 0,
  createdAt: row.updated_at ?? '',
  description: row.description ?? '',
  github: row.github ?? undefined,
  identifier: row.identifier,
  installCount: row.installs ?? 0,
  isFeatured: false,
  isOfficial: false,
  isValidated: false,
  name: row.name ?? row.identifier,
  ratingCount: 0,
  updatedAt: row.updated_at ?? '',
  version: row.version ?? '',
});

export const toDetail = (row: CatalogRow): MarketSkillDetail => ({
  author: row.author?.name ? { name: row.author.name, url: row.author.url } : undefined,
  category: row.category ?? undefined,
  content: row.content,
  createdAt: row.updated_at ?? '',
  description: row.description ?? '',
  github: row.github ?? undefined,
  identifier: row.identifier,
  installCount: row.installs ?? 0,
  isFeatured: false,
  isOfficial: false,
  isValidated: false,
  manifest: (row.manifest ?? {}) as MarketSkillDetail['manifest'],
  name: row.name ?? row.identifier,
  overview: { summary: row.description ?? undefined },
  ratingCount: 0,
  repository: row.repo ?? undefined,
  resources: (row.resources ?? {}) as MarketSkillDetail['resources'],
  updatedAt: row.updated_at ?? '',
  version: row.version ?? '',
  versionNumber: 0,
  versions: [],
});

const catalogHasRows = async (db: LobeChatDatabase) =>
  (await db.execute(sql`SELECT 1 FROM skill_catalog LIMIT 1`)).rows.length > 0;

export const requireSeededCatalog = async (db: LobeChatDatabase) => {
  if (!(await catalogHasRows(db))) throw new CatalogUnavailableError('table is empty');
};

// Both the list and its category counts must use the same search. A plain
// PostgreSQL install, or a term rejected by BM25, can still use literal text.
async function withSkillSearch<T>(
  query: string | undefined,
  run: (filter: ReturnType<typeof sql>, ranked: boolean) => Promise<T>,
): Promise<T> {
  const q = query?.trim();
  if (!q) return run(sql`TRUE`, false);

  try {
    return await run(sql`(name @@@ ${q} OR description @@@ ${q})`, true);
  } catch (error) {
    if (isCatalogUnavailable(error)) throw error;
    const like = `%${q.replaceAll(/[%_\\]/g, (c) => `\\${c}`)}%`;
    return run(sql`(name ILIKE ${like} OR description ILIKE ${like})`, false);
  }
}

export async function searchSkills(
  db: LobeChatDatabase,
  params: SkillCatalogQuery = {},
): Promise<MarketSkillListResponse> {
  const page = Number.isSafeInteger(params.page) && params.page! > 0 ? params.page! : 1;
  const pageSize = Number.isSafeInteger(params.pageSize)
    ? Math.min(Math.max(params.pageSize!, 1), 100)
    : 20;
  // The agent tool can call this directly, outside the router's enum validation.
  const fallback =
    params.sort && Object.hasOwn(ORDER_COLUMNS, params.sort)
      ? ORDER_COLUMNS[params.sort]
      : ORDER_COLUMNS.installCount;
  const dir = params.order === 'asc' || params.order === 'desc' ? params.order : fallback.dir;

  const { rows, totalCount } = await withSkillSearch(params.q, async (search, ranked) => {
    const order =
      ranked && (!params.sort || params.sort === 'relevance')
        ? sql`paradedb.score(identifier) DESC`
        : sql.raw(`${fallback.column} ${dir} NULLS LAST`);
    const filter =
      params.category && params.category !== 'all'
        ? sql`category = ${params.category} AND ${search}`
        : search;

    // Keep the count separate from the ordered page so the installs index
    // can stop at LIMIT without buffering every row's JSON in a window.
    const { rows } = await db.execute<CatalogRow>(sql`
      SELECT ${sql.raw(LIST_COLUMNS)}, (SELECT count(*) FROM skill_catalog WHERE ${filter}) AS total
      FROM skill_catalog
      WHERE ${filter}
      ORDER BY ${order}, identifier ASC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    `);
    if (rows.length || page === 1) return { rows, totalCount: Number(rows[0]?.total ?? 0) };
    const counts = await db.execute<{ total: string }>(
      sql`SELECT count(*) AS total FROM skill_catalog WHERE ${filter}`,
    );
    return { rows, totalCount: Number(counts.rows[0]?.total ?? 0) };
  });

  const items = rows.map(toListItem);

  // A migrated-but-empty table (fresh deployment) must not render an empty
  // market: treat it as "not seeded" so the caller falls back upstream.
  if (totalCount === 0) await requireSeededCatalog(db);

  return {
    currentPage: page,
    items,
    pageSize,
    totalCount,
    totalPages: Math.ceil(totalCount / pageSize),
  };
}

export async function getSkillFromCatalog(
  db: LobeChatDatabase,
  identifier: string,
): Promise<MarketSkillDetail | undefined> {
  const { rows } = await db.execute<CatalogRow>(sql`
    SELECT ${sql.raw(DETAIL_COLUMNS)} FROM skill_catalog WHERE identifier = ${identifier} LIMIT 1
  `);
  const row = rows[0];

  if (row) return toDetail(row);

  await requireSeededCatalog(db);
  return undefined;
}

export async function getSkillCategoriesFromCatalog(
  db: LobeChatDatabase,
  q?: string,
): Promise<MarketSkillCategory[]> {
  const { rows } = await withSkillSearch(q, (search) =>
    db.execute<{ category: string; count: number }>(sql`
      SELECT category, count(*)::int AS count
      FROM skill_catalog
      WHERE category IS NOT NULL AND ${search}
      GROUP BY category
      ORDER BY count DESC, category ASC
    `),
  );

  const categories = rows.map((r) => ({
    category: r.category,
    count: Number(r.count),
  }));
  if (categories.length === 0) await requireSeededCatalog(db);

  return categories;
}

/** Installs are counted locally so the store never reports upstream numbers. */
export async function incrementSkillInstall(db: LobeChatDatabase, identifier: string) {
  await db.execute(sql`
    UPDATE skill_catalog SET installs = coalesce(installs, 0) + 1 WHERE identifier = ${identifier}
  `);
}
