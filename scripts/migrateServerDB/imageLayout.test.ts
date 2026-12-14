import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Regression: `docker.cjs` requires `./dualJournalRunner.cjs` (the default migrator since
 * #739), but only the root Dockerfile shipped it. Images built with Dockerfile.prebuilt or
 * staged by `deploy-local.sh` (`moz -u`) would fail to migrate on boot and never start.
 * Every recipe that ships the migration entry point must ship everything it requires,
 * including both journals.
 */
const root = path.join(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

const localRequires = [
  ...read('scripts/migrateServerDB/docker.cjs').matchAll(/require\('\.\/([^']+)'\)/g),
].map((match) => match[1]);

describe('migration entry point image layout', () => {
  it('docker.cjs still requires its helpers from the same directory', () => {
    expect(localRequires).toEqual(expect.arrayContaining(['errorHint', 'dualJournalRunner.cjs']));
  });

  it.each(['Dockerfile', 'Dockerfile.prebuilt', 'scripts/deploy-local.sh'])(
    '%s ships every file docker.cjs requires',
    (recipe) => {
      const source = read(recipe);
      expect(source).toContain('docker.cjs');
      for (const required of localRequires) {
        const file = required.includes('.') ? required : `${required}.js`;
        expect(source, `${recipe} must copy ${file}`).toContain(`migrateServerDB/${file}`);
      }
      // The runner reads both journals beside docker.cjs (TRACK_FOLDERS).
      for (const folder of ['migrations', 'migrations-aico']) {
        expect(source, `${recipe} must copy ${folder}`).toMatch(
          new RegExp(String.raw`packages/database/${folder}\b[^\n]*\b${folder}\b`),
        );
      }
    },
  );
});

it('includes every required module in the default-deny prebuilt context', () => {
  const rules = read('Dockerfile.prebuilt.dockerignore').split('\n');
  for (const mod of localRequires) {
    expect(rules).toContain('!scripts/migrateServerDB/' + (mod.includes('.') ? mod : mod + '.js'));
  }
});

it.each(['docker.cjs', 'index.ts'])(
  '%s enforces search readiness before releasing the migration connection',
  (file) => {
    const source = read('scripts/migrateServerDB/' + file);
    expect(source).toMatch(/PgSearchNotReadyError.*pgSearchGuard/);
    expect(source).toMatch(
      /await runDualJournal\([\s\S]*await assertPgSearchReady\([\s\S]*connection\.release/,
    );
    if (file === 'index.ts') expect(source).toContain('path.join(__dirname');
  },
);
