import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, mkdirSync, openSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { ActionDraft, ActionReceipt, ActionStatus } from '~common/panabot/integrations';

import { runLocalDatabaseMigrations } from '../../../database/migrations/runner';

const processId = randomUUID();
const migrations = [
  {
    name: 'integration_action_receipts',
    version: 1,
    statements: [
      `CREATE TABLE receipts (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, instance TEXT NOT NULL, provider TEXT NOT NULL, target TEXT NOT NULL, createdAt INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT) STRICT`,
      'CREATE INDEX receipt_history ON receipts(createdAt DESC)',
    ],
  },
  {
    name: 'cancel_before_dispatch',
    version: 2,
    statements: ['CREATE TABLE cancelled_commands (id TEXT PRIMARY KEY) STRICT'],
  },
];
const publicColumns = 'id, createdAt, provider, target, status, reason';

export class ActionLedger {
  constructor(
    private readonly directory: string,
    private readonly instance: string = processId,
  ) {}

  private withDb<T>(work: (db: DatabaseSync) => T) {
    mkdirSync(this.directory, { mode: 0o700, recursive: true });
    const file = path.join(this.directory, 'integration-actions.sqlite');
    const fd = openSync(
      file,
      constants.O_CREAT | constants.O_RDWR | (constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    closeSync(fd);
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA busy_timeout=3000');
      runLocalDatabaseMigrations(db, migrations);
      db.prepare(
        "UPDATE receipts SET status='needs_review', reason='PANABOT_ACTION_UNCERTAIN' WHERE status='sending' AND instance<>?",
      ).run(this.instance);
      return work(db);
    } finally {
      db.close();
    }
  }

  recent(): ActionReceipt[] {
    return this.withDb(
      (db) =>
        db
          .prepare(
            `SELECT ${publicColumns} FROM receipts ORDER BY createdAt DESC,rowid DESC LIMIT 50`,
          )
          .all() as unknown as ActionReceipt[],
    );
  }

  private fingerprint(draft: ActionDraft) {
    return createHash('sha256')
      .update(JSON.stringify([draft.provider, draft.targetId, draft.title, draft.body]))
      .digest('hex');
  }

  existing(draft: ActionDraft): ActionReceipt | undefined {
    return this.withDb((db) => {
      const row = db
        .prepare(`SELECT fingerprint,${publicColumns} FROM receipts WHERE id=?`)
        .get(draft.id);
      if (!row) return undefined;
      if (row.fingerprint !== this.fingerprint(draft)) throw new Error('PANABOT_ACTION_CONFLICT');
      const { fingerprint: _fingerprint, ...receipt } = row;
      return receipt as unknown as ActionReceipt;
    });
  }

  claim(draft: ActionDraft, label: string) {
    return this.withDb((db) => {
      if (db.prepare('SELECT 1 FROM cancelled_commands WHERE id=?').get(draft.id))
        throw new Error('PANABOT_ACTION_CANCELLED');
      return Boolean(
        db
          .prepare(
            "INSERT INTO receipts(id, fingerprint, instance, provider, target, createdAt, status) VALUES(?,?,?,?,?,?,'sending') ON CONFLICT(id) DO NOTHING",
          )
          .run(draft.id, this.fingerprint(draft), this.instance, draft.provider, label, Date.now())
          .changes,
      );
    });
  }

  cancel(id: string) {
    return this.withDb((db) => {
      db.prepare('INSERT OR IGNORE INTO cancelled_commands(id) VALUES(?)').run(id);
      db.prepare(
        "UPDATE receipts SET status='needs_review', reason='PANABOT_ACTION_UNCERTAIN' WHERE id=? AND status='sending' AND instance=?",
      ).run(id, this.instance);
    });
  }

  finish(id: string, status: Exclude<ActionStatus, 'sending'>, reason: string | null = null) {
    return this.withDb((db) => {
      db.prepare(
        "UPDATE receipts SET status=?, reason=? WHERE id=? AND status='sending' AND instance=?",
      ).run(status, reason, id, this.instance);
      return db.prepare(`SELECT ${publicColumns} FROM receipts WHERE id=?`).get(id) as unknown as
        ActionReceipt | undefined;
    });
  }
}
