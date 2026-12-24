// @vitest-environment node
import path from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { readOrganizationReadiness } from '../../../../../apps/server/src/services/aico/org/readiness';
import { isOptionalPgSearchMigration } from '../../../../../scripts/migrateServerDB/bm25Compatibility';

describe('organization upgrade inventory', () => {
  const db = new PGlite({ extensions: { vector } });
  beforeAll(async () => {
    for (const folder of ['migrations', 'migrations-aico']) {
      for (const migration of readMigrationFiles({
        migrationsFolder: path.join(__dirname, '../../..', folder),
      })) {
        if (isOptionalPgSearchMigration(migration)) continue;
        if (migration.sql.some((sql) => sql.includes('ADD COLUMN "archived_into_team_id"'))) {
          await db.exec(`
      INSERT INTO users (id) VALUES ('sensitive-user'), ('second');
      INSERT INTO organizations (id,name,slug,public_code,owner_user_id,wallet_balance_micro_usd)
        VALUES ('a','sensitive-name','a','a','sensitive-user',9007199254740993), ('b','B','b','b','second',5);
      INSERT INTO organization_members (id,org_id,user_id,role,status)
        VALUES ('m','a','sensitive-user','owner','active'), ('n','b','second','owner','active');
      INSERT INTO organization_teams (id,org_id,name,slug,is_default) VALUES ('t','b','team','team',true);
      INSERT INTO organization_team_members (id,team_id,org_member_id) VALUES ('l','t','m');
      INSERT INTO member_budgets (id,org_id,org_member_id,period_amount_micro_usd,reserved_micro_usd,pending_period,pending_period_amount_micro_usd)
        VALUES ('g','a','m',100,140,'monthly',40);
      INSERT INTO usage_holds(id,mode,subject_type,user_id,org_id,org_member_id,budget_id,billing_source,operation,model_id,unit,multiplier_bp,expires_at)
        SELECT mode,mode,'budget','sensitive-user','a','m','g','organization','chat','m','billed',10000,now()+interval '1 hour' FROM (VALUES ('shadow'),('enforce')) modes(mode);
      INSERT INTO wallet_transactions (id,org_id,type,amount_toman,amount_micro_usd,balance_before_micro_usd,balance_after_micro_usd)
        VALUES ('tx','a','manual_credit',0,9007199254741133,0,9007199254741133),
               ('debit','a','allocate',0,140,9007199254741133,9007199254740993);
      INSERT INTO aico_key_outbox (id,org_id,action,next_attempt_at,last_error)
        VALUES ('job','a','reclaim_member',now(),'sensitive-error');
    `);

          const snapshot = async () =>
            Promise.all(
              [
                'organizations',
                'organization_members',
                'organization_teams',
                'organization_team_members',
                'member_budgets',
                'wallet_transactions',
                'usage_holds',
                'aico_key_outbox',
              ].map(async (table) =>
                (
                  await db.query<{ payload: Record<string, unknown> }>(
                    `SELECT to_jsonb(t) AS payload FROM ${table} t ORDER BY id`,
                  )
                ).rows.map((row) => row.payload),
              ),
            );
          const before = await snapshot();
          for (const statement of migration.sql) await db.exec(statement);
          expect(await snapshot()).toMatchObject(before);
          expect(
            (
              await db.query(
                'SELECT DISTINCT membership_generation,archived_at FROM organization_members CROSS JOIN organization_teams',
              )
            ).rows,
          ).toEqual([{ membership_generation: 1, archived_at: null }]);
        } else for (const statement of migration.sql) await db.exec(statement);
      }
    }
  }, 60_000);

  afterAll(async () => db.close());

  it('reports cross-organization links without disclosing identities or double counting prepaid funds', async () => {
    const report = await readOrganizationReadiness(async (statement) => {
      if (statement.includes('WITH links')) {
        expect((await db.query('SHOW transaction_read_only')).rows).toEqual([
          { transaction_read_only: 'on' },
        ]);
      }
      return db.query(statement);
    });
    expect(JSON.stringify(report)).not.toContain('sensitive');
    expect(report.teams).toMatchObject({ invalid_defaults: 1, invalid_links: 1, missing_links: 1 });
    expect(report.budgets).toMatchObject({
      current_grants_micro_usd: '100',
      prepaid_micro_usd: '40',
      inconsistent_reservations: 0,
    });
    expect(report.wallets).toMatchObject({
      wallet_micro_usd: '9007199254740998',
      incomplete_history: 1,
      nonzero_origin_or_drift: 0,
    });
    expect(report.holds).toMatchObject({
      shadow_without_epoch: 1,
      invalid_hold_scope: 1,
      open_holds: 2,
    });
    expect(report.outbox?.outstanding).toBe(1);
    expect((await db.query('SHOW transaction_read_only')).rows).toEqual([
      { transaction_read_only: 'off' },
    ]);
  });

  it('backfills default reporting_time_zone and version for pre-existing organizations', async () => {
    const rows = (
      await db.query(
        'SELECT id, reporting_time_zone, reporting_time_zone_version, wallet_balance_micro_usd::text AS balance FROM organizations ORDER BY id',
      )
    ).rows;
    expect(rows).toEqual([
      {
        balance: '9007199254740993',
        id: 'a',
        reporting_time_zone: 'Asia/Tehran',
        reporting_time_zone_version: 1,
      },
      {
        balance: '5',
        id: 'b',
        reporting_time_zone: 'Asia/Tehran',
        reporting_time_zone_version: 1,
      },
    ]);
  });

  it('rolls back a failed inventory instead of returning a partial report', async () => {
    const calls: string[] = [];
    await expect(
      readOrganizationReadiness(async (statement) => {
        calls.push(statement);
        if (statement.includes('WITH links')) throw new Error('timeout');
        return { rows: [] };
      }),
    ).rejects.toThrow('timeout');
    expect(calls.at(-1)).toBe('ROLLBACK');
  });
});
