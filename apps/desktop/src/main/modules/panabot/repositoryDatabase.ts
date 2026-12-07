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
  {
    name: 'panabot_openbot_parity',
    statements: [
      `CREATE TABLE IF NOT EXISTS scoped_memories (
        id TEXT PRIMARY KEY,
        scope_kind TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        content TEXT NOT NULL,
        tags TEXT NOT NULL CHECK (json_valid(tags)),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`,
      'CREATE INDEX IF NOT EXISTS scoped_memories_lookup ON scoped_memories(scope_kind, scope_id, updated_at)',
      `CREATE TABLE IF NOT EXISTS run_annotations (
        run_id TEXT PRIMARY KEY,
        pinned INTEGER NOT NULL DEFAULT 0,
        reactions TEXT NOT NULL CHECK (json_valid(reactions)),
        updated_at INTEGER NOT NULL
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS html_visuals (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        title TEXT NOT NULL,
        html TEXT NOT NULL,
        height INTEGER,
        created_at INTEGER NOT NULL
      ) STRICT`,
      'CREATE INDEX IF NOT EXISTS html_visuals_run ON html_visuals(run_id, created_at)',
      `CREATE TABLE IF NOT EXISTS dashboard_cards (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        config TEXT NOT NULL CHECK (json_valid(config)),
        sort_order INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS data_table_rows (
        id TEXT PRIMARY KEY,
        table_name TEXT NOT NULL,
        data TEXT NOT NULL CHECK (json_valid(data)),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`,
      'CREATE INDEX IF NOT EXISTS data_table_rows_lookup ON data_table_rows(table_name, updated_at)',
      `CREATE TABLE IF NOT EXISTS hooks (
        provider TEXT PRIMARY KEY,
        data TEXT NOT NULL CHECK (json_valid(data))
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS hook_events (
        installation TEXT NOT NULL,
        event TEXT NOT NULL,
        thread TEXT,
        run TEXT,
        delivery TEXT,
        PRIMARY KEY(installation, event)
      ) STRICT`,
      'CREATE INDEX IF NOT EXISTS hook_outbox ON hook_events(installation, delivery)',
      `CREATE TABLE IF NOT EXISTS channel_messages (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL,
        sender_kind TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        content TEXT NOT NULL,
        artifact_ids TEXT NOT NULL CHECK (json_valid(artifact_ids)),
        created_at INTEGER NOT NULL
      ) STRICT`,
      'CREATE INDEX IF NOT EXISTS channel_messages_group ON channel_messages(group_id, created_at)',
      `CREATE TABLE IF NOT EXISTS agent_tasks (
        id TEXT PRIMARY KEY,
        group_id TEXT,
        owner_bot_id TEXT NOT NULL,
        created_by_bot_id TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL,
        result TEXT NOT NULL,
        artifact_ids TEXT NOT NULL CHECK (json_valid(artifact_ids)),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS event_waits (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        run_id TEXT,
        provider TEXT NOT NULL,
        event_filter TEXT NOT NULL CHECK (json_valid(event_filter)),
        status TEXT NOT NULL,
        payload TEXT,
        created_at INTEGER NOT NULL,
        resolved_at INTEGER
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS local_mcp_servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        transport TEXT NOT NULL,
        config TEXT NOT NULL CHECK (json_valid(config)),
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS email_accounts (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        address TEXT NOT NULL,
        config TEXT NOT NULL CHECK (json_valid(config)),
        updated_at INTEGER NOT NULL
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS email_rules (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        name TEXT NOT NULL,
        condition TEXT NOT NULL CHECK (json_valid(condition)),
        action TEXT NOT NULL CHECK (json_valid(action)),
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS crm_records (
        id TEXT PRIMARY KEY,
        contact_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL CHECK (json_valid(payload)),
        updated_at INTEGER NOT NULL
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS published_sites (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        source_dir TEXT NOT NULL,
        public_url TEXT,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`,
    ],
    version: 6,
  },
  {
    name: 'panabot_run_checkpoints',
    statements: [
      `CREATE TABLE IF NOT EXISTS run_checkpoints (
        run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
        turn INTEGER NOT NULL,
        active_model_id TEXT NOT NULL,
        messages_json TEXT NOT NULL CHECK (json_valid(messages_json)),
        requested_files_json TEXT NOT NULL CHECK (json_valid(requested_files_json)),
        updated_at INTEGER NOT NULL
      ) STRICT`,
    ],
    version: 7,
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
