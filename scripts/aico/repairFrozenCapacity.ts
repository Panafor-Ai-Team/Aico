import { randomUUID } from 'node:crypto';

import pg from 'pg';

/**
 * Restore 0148's dropped checkpoint inputs from a pre-0148 backup, restored
 * into a separate database. Preview with:
 * PRE_0148_DATABASE_URL=... DATABASE_URL=... bun scripts/aico/repairFrozenCapacity.ts
 * Add --apply to repair matching wallets. Each update is independently retryable.
 */
export const readFrozenCheckpoints = `
  SELECT id, user_id, frozen_micro_usd,
         usage_baseline_micro_usd + floor(
           greatest(0, frozen_micro_usd - billed_usage_before_baseline_micro_usd)::numeric
           * 10000 / greatest(1, checkpoint_multiplier_bp)
         )::bigint AS capacity
  FROM user_wallets
  WHERE balance_micro_usd = 0 AND frozen_micro_usd > 0 AND id > $1
  ORDER BY id LIMIT 100`;

export const matchingFrozenWallet = `
  WHERE id = $1 AND user_id = $2 AND frozen_micro_usd = $3
    AND balance_micro_usd = 0 AND raw_capacity_micro_usd = 0 AND frozen_raw_capacity_micro_usd = 0
    AND NOT EXISTS (
      SELECT 1 FROM wallet_transactions t WHERE t.user_id = user_wallets.user_id
        AND t.type IN ('personal_unfreeze', 'personal_freeze')
    )`;

// An already-reactivated wallet is repairable only when its sole restoration returned
// exactly the snapshot balance and zero capacity, with no subsequent ledger activity.
export const matchingRestoredWallet = `
  WHERE id = $1 AND user_id = $2 AND balance_micro_usd = $3 AND is_active
    AND frozen_micro_usd = 0 AND raw_capacity_micro_usd = 0 AND frozen_raw_capacity_micro_usd = 0
    AND NOT EXISTS (SELECT 1 FROM wallet_transactions t
      WHERE t.user_id = user_wallets.user_id AND t.type = 'personal_freeze')
    AND (SELECT count(*) FROM wallet_transactions t
      WHERE t.user_id = user_wallets.user_id AND t.type = 'personal_unfreeze') = 1
    AND EXISTS (SELECT 1 FROM wallet_transactions restored
      WHERE restored.user_id = user_wallets.user_id AND restored.type = 'personal_unfreeze'
        AND restored.amount_micro_usd = $3
        AND restored.metadata->>'restoredRawCapacityMicroUsd' = '0'
        AND NOT EXISTS (SELECT 1 FROM wallet_transactions later
          WHERE later.user_id = restored.user_id AND later.org_id IS NULL
            AND later.id <> restored.id AND later.created_at >= restored.created_at))`;

export const repairRestoredWallet = `
  WITH repaired AS (
    UPDATE user_wallets SET raw_capacity_micro_usd = $4 ${matchingRestoredWallet} RETURNING user_id
  )
  INSERT INTO aico_key_outbox(id, action, user_id, status, next_attempt_at)
  SELECT $5, 'sync_user_key', user_id, 'pending', now() FROM repaired`;

const repair = async () => {
  const sourceUrl = process.env.PRE_0148_DATABASE_URL;
  const targetUrl = process.env.DATABASE_URL;
  if (!sourceUrl || !targetUrl || sourceUrl === targetUrl) {
    throw new Error(
      'Set PRE_0148_DATABASE_URL to the restored backup and DATABASE_URL to the target',
    );
  }
  const apply = process.argv.includes('--apply');
  const source = new pg.Pool({ connectionString: sourceUrl });
  const target = new pg.Pool({ connectionString: targetUrl });
  let cursor = '';
  try {
    while (true) {
      const { rows } = await source.query<{
        id: string;
        user_id: string;
        frozen_micro_usd: string;
        capacity: string;
      }>(readFrozenCheckpoints, [cursor]);
      if (!rows.length) break;
      for (const row of rows) {
        cursor = row.id;
        if (BigInt(row.capacity) <= 0n) continue;
        const params = [row.id, row.user_id, row.frozen_micro_usd];
        let result = apply
          ? await target.query(
              `UPDATE user_wallets SET frozen_raw_capacity_micro_usd = $4 ${matchingFrozenWallet}`,
              [...params, row.capacity],
            )
          : await target.query(`SELECT id FROM user_wallets ${matchingFrozenWallet}`, params);
        if (!result.rowCount) {
          result = apply
            ? await target.query(repairRestoredWallet, [...params, row.capacity, randomUUID()])
            : await target.query(`SELECT id FROM user_wallets ${matchingRestoredWallet}`, params);
        }
        console.info(
          row.id,
          result.rowCount ? (apply ? 'repaired' : 'eligible') : 'skipped',
          row.capacity,
        );
      }
    }
  } finally {
    await Promise.all([source.end(), target.end()]);
  }
};

if (import.meta.main) await repair();
