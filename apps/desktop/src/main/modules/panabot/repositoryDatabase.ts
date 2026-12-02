import { createHash } from 'node:crypto';
import { closeSync, constants, mkdirSync, openSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { PanabotScope } from '~common/panabot/contracts';

import { runLocalDatabaseMigrations } from '../../database/migrations/runner';
import type { LocalDatabaseMigration } from '../../database/migrations/types';

const migrations: readonly LocalDatabaseMigration[] = [
  {
    name: 'panabot_local_state',
    statements: [
      `CREATE TABLE entities (
        kind TEXT NOT NULL,
        id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision > 0),
        data TEXT NOT NULL CHECK (json_valid(data)),
        PRIMARY KEY (kind, id)
      ) STRICT`,
      `CREATE TABLE runs (
        id TEXT PRIMARY KEY,
        parent_id TEXT REFERENCES runs(id),
        retry_of TEXT UNIQUE REFERENCES runs(id),
        ordinal INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        data TEXT NOT NULL CHECK (json_valid(data))
      ) STRICT`,
      'CREATE INDEX runs_queue ON runs(status, created_at, id)',
      'CREATE UNIQUE INDEX runs_child_order ON runs(parent_id, ordinal) WHERE parent_id IS NOT NULL',
      `CREATE TABLE command_receipts (
        id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL
      ) STRICT`,
      `CREATE TABLE events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        related_entity_id TEXT,
        at INTEGER NOT NULL
      ) STRICT`,
      'CREATE INDEX events_entity ON events(entity_id, seq)',
      `CREATE TABLE routine_occurrences (
        routine_id TEXT NOT NULL,
        scheduled_for TEXT NOT NULL,
        run_id TEXT REFERENCES runs(id),
        PRIMARY KEY (routine_id, scheduled_for)
      ) STRICT`,
    ],
    version: 1,
  },
  {
    name: 'ordered_workflow_steps',
    statements: [
      'ALTER TABLE runs ADD COLUMN predecessor_id TEXT REFERENCES runs(id)',
      'CREATE INDEX runs_successors ON runs(predecessor_id) WHERE predecessor_id IS NOT NULL',
    ],
    version: 2,
  },
  {
    name: 'bot_mission_history',
    statements: [
      "CREATE INDEX runs_by_bot ON runs(json_extract(data, '$.botId'), created_at)",
      "CREATE INDEX runs_by_update ON runs(json_extract(data, '$.updatedAt'), created_at)",
    ],
    version: 3,
  },
  {
    name: 'panabot_thread_history',
    statements: [
      "CREATE INDEX runs_by_thread ON runs(json_extract(data, '$.botId'), json_extract(data, '$.threadId'), created_at)",
    ],
    version: 4,
  },
  {
    name: 'panabot_matched_usage_costs',
    statements: [
      `CREATE TABLE matched_usage_costs (
        receipt_id TEXT PRIMARY KEY,
        ledger_id TEXT NOT NULL UNIQUE,
        cost_micro_usd INTEGER NOT NULL CHECK (cost_micro_usd >= 0)
      ) STRICT`,
      'CREATE INDEX events_kind_time ON events(kind, at)',
    ],
    version: 5,
  },
];

export function scopeDirectory(storageRoot: string, scope: PanabotScope): string {
  if (!scope.ownerKey?.trim()) throw new Error('PANABOT_SCOPE_REQUIRED');
  const owner = createHash('sha256')
    .update(JSON.stringify([scope.ownerKey, scope.organizationId]))
    .digest('hex');
  return path.join(storageRoot, 'panabot', owner);
}

export function openRepositoryDatabase(storageRoot: string, scope: PanabotScope): DatabaseSync {
  const directory = scopeDirectory(storageRoot, scope);
  mkdirSync(directory, { mode: 0o700, recursive: true });
  const filename = path.join(directory, 'panabot.sqlite3');
  // SQLite uses the database permissions when it creates WAL and shared-memory files.
  const fd = openSync(
    filename,
    constants.O_RDWR | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0),
    0o600,
  );
  closeSync(fd);
  const database = new DatabaseSync(filename);
  try {
    database.exec(
      'PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;',
    );
    runLocalDatabaseMigrations(database, migrations);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}
