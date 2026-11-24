// @vitest-environment node
import path from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { expect, it } from 'vitest';

import { migrationUsesPgSearchOrBm25 } from '../../../../../scripts/migrateServerDB/bm25Compatibility';
import { readTrack } from '../../../../../scripts/migrateServerDB/dualJournal/runner';

it('upgrades and replays the main journal with existing workspace works and untagged memories', async () => {
  const { entries } = readTrack('main', path.join(__dirname, '../../../migrations'));
  const target = entries.findIndex((entry) => entry.tag === '0143_workspace_works_memory_models');
  expect(target).toBeGreaterThan(0);

  const db = new PGlite({ extensions: { vector } });
  const apply = async (statements: string[]) => {
    for (const sql of statements) await db.exec(sql);
  };
  const addWork = (id: string, type: string, user: string) =>
    db.query(
      `INSERT INTO works (id, type, resource_type, resource_id, tool_name, tool_identifier, user_id, workspace_id, visibility)
       VALUES ($1, $2, 'link', 'shared-id', 'tool', 'tool', $3, 'ws', 'public')`,
      [id, type, user],
    );

  try {
    for (const entry of entries.slice(0, target)) {
      if (!migrationUsesPgSearchOrBm25(entry.statements)) await apply(entry.statements);
    }
    await db.exec(`
      INSERT INTO users (id) VALUES ('owner-a'), ('owner-b');
      INSERT INTO workspaces (id, slug, name, primary_owner_id) VALUES ('ws', 'ws', 'Workspace', 'owner-a');
      INSERT INTO user_memories_activities (id, type, narrative) VALUES ('old', 'activity', 'Legacy memory');
    `);
    await addWork('a', 'external', 'owner-a');
    await expect(addWork('b', 'external', 'owner-b')).rejects.toMatchObject({ code: '23505' });

    await apply(entries[target].statements);
    await addWork('b', 'external', 'owner-b');
    await addWork('c', 'document', 'owner-a');
    await apply(entries[target].statements);

    expect((await db.query('SELECT id FROM works ORDER BY id')).rows).toEqual([
      { id: 'a' },
      { id: 'b' },
      { id: 'c' },
    ]);
    await expect(addWork('d', 'external', 'owner-a')).rejects.toMatchObject({
      code: '23505',
      constraint: 'works_external_workspace_owner_unique',
    });
    await expect(addWork('e', 'document', 'owner-b')).rejects.toMatchObject({
      code: '23505',
      constraint: 'works_resource_workspace_unique',
    });
    expect(
      (
        await db.query(
          "SELECT embedding_model, narrative FROM user_memories_activities WHERE id = 'old'",
        )
      ).rows,
    ).toEqual([{ embedding_model: null, narrative: 'Legacy memory' }]);
  } finally {
    await db.close();
  }
}, 30_000);
