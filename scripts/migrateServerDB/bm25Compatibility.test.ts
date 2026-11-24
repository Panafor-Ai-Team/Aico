import { createHash } from 'node:crypto';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { isOptionalPgSearchMigration, isPgSearchUnavailableError } from './bm25Compatibility';
import { readTracks } from './dualJournal/runner';

const tracks = readTracks(path.join(__dirname, '../../packages/database'));

describe('pg_search migration compatibility', () => {
  it('skips only the two shipped search migrations across both journals', () => {
    const skipped = tracks.flatMap((track) =>
      track.entries.filter(isOptionalPgSearchMigration).map((entry) => entry.tag),
    );
    expect(skipped).toEqual(['0090_enable_pg_search', '0093_add_bm25_indexes_with_icu']);
  });

  it.each([
    '-- pg_search is optional\nCREATE TABLE settings (id int);',
    "INSERT INTO search_options (name) VALUES ('bm25');",
    'CREATE INDEX bm25_label_idx ON labels (name);',
    'CREATE EXTENSION IF NOT EXISTS pg_search;--> statement-breakpoint\nALTER TABLE docs ADD COLUMN title text;',
  ])('keeps ordinary or mixed SQL pending for execution: %s', (sql) => {
    const hash = createHash('sha256').update(sql).digest('hex');
    expect(isOptionalPgSearchMigration({ hash })).toBe(false);
  });
});

describe('isPgSearchUnavailableError', () => {
  it('matches Neon deprecated extension errors', () => {
    expect(
      isPgSearchUnavailableError(
        Object.assign(new Error('Failed query'), {
          cause: new Error('extension "pg_search" is deprecated and no longer allowed'),
        }),
      ),
    ).toBe(true);
  });

  it('rejects unrelated errors', () => {
    expect(isPgSearchUnavailableError(new Error('relation users does not exist'))).toBe(false);
  });
});
