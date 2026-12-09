import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle as pgliteDrizzle } from 'drizzle-orm/pglite';
import { migrate as pgliteMigrate } from 'drizzle-orm/pglite/migrator';
import { sql } from 'drizzle-orm';

/**
 * Env var holding the path of a fully migrated PGlite data dir dump.
 *
 * Set by `tests/pgliteSnapshot.globalSetup.ts` once per Vitest run and read by
 * `getTestDB()` in every test file. Test files are isolated, so without the
 * snapshot each file re-ran all migrations (~1.7s uncontended); under CI CPU
 * contention that first `getTestDB()` call intermittently exceeded the 10s
 * hook timeout. Restoring the dump takes ~0.2s.
 */
export const PGLITE_SNAPSHOT_ENV = 'LOBE_TEST_PGLITE_SNAPSHOT';

export const migrationsFolder = join(__dirname, '../../migrations');
export const aicoMigrationsFolder = join(__dirname, '../../migrations-aico');

export const createPGlite = (loadDataDir?: Blob) =>
  new PGlite({ extensions: { vector }, loadDataDir });

export const applyAicoMigrations = async (db: ReturnType<typeof pgliteDrizzle>) => {
  // Upstream's `migrations/` journal ends with newer `created_at` timestamps than
  // `migrations-aico/`, so Drizzle's stock migrator skips `migrations-aico/` on a
  // second call. Apply every Aico SQL statement explicitly, matching dualJournalRunner.cjs.
  const aicoMigrations = readMigrationFiles({ migrationsFolder: aicoMigrationsFolder });
  for (const migration of aicoMigrations) {
    for (const stmt of migration.sql) {
      await db.execute(sql.raw(stmt));
    }
    await db.execute(
      sql`INSERT INTO "drizzle"."__drizzle_migrations" (hash, created_at) VALUES (${migration.hash}, ${migration.folderMillis})`,
    );
  }
};

/**
 * Run every migration on a fresh PGlite instance and write its data dir dump to `filePath`.
 */
export const writeMigratedPGliteSnapshot = async (filePath: string) => {
  const pglite = createPGlite();

  try {
    // pg_search migrations skip themselves when the extension is unavailable, as in PGlite.
    // Run upstream migrations first, then Aico's own migrations-aico/ journal (matching dualJournalRunner.cjs).
    const db = pgliteDrizzle({ client: pglite });
    await pgliteMigrate(db, { migrationsFolder });
    await applyAicoMigrations(db);
    const dump = await pglite.dumpDataDir('none');
    await writeFile(filePath, Buffer.from(await dump.arrayBuffer()));
  } finally {
    await pglite.close();
  }
};

/**
 * Read the snapshot announced by the global setup, or `undefined` when the
 * current run has none (e.g. a Vitest config without the global setup).
 */
export const readPGliteSnapshot = (): Blob | undefined => {
  const filePath = process.env[PGLITE_SNAPSHOT_ENV];
  if (!filePath) return;

  return new Blob([readFileSync(filePath)]);
};
