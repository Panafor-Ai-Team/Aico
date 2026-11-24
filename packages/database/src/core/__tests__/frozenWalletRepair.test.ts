// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

import {
  matchingFrozenWallet,
  readFrozenCheckpoints,
  repairRestoredWallet,
} from '../../../../../scripts/aico/repairFrozenCapacity';
import {
  walletBreaches,
  type WalletRow,
  walletTotalsQuery,
} from '../../../../../scripts/aico/walletReconciliation';

it('reconciles a wallet after a credit, manual debit and freeze', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE user_wallets(user_id text, balance_micro_usd bigint, raw_capacity_micro_usd bigint,
        frozen_micro_usd bigint, frozen_raw_capacity_micro_usd bigint, is_active boolean, openrouter_key_id text, last_synced_at timestamptz);
      CREATE TABLE wallet_transactions(user_id text, org_id text, amount_micro_usd bigint, metadata jsonb, type text);
      CREATE TABLE usage_logs(user_id text, cost_micro_usd bigint);
      INSERT INTO user_wallets VALUES ('user', 0, 0, 80, 40, false, null, null);
      INSERT INTO wallet_transactions VALUES ('user', null, 100, '{"rawCapacityAddedMicroUsd":50}', 'manual_credit'),
        ('user', null, -20, '{"rawCapacityRemovedMicroUsd":10}', 'manual_debit'), ('user', null, -80, '{"frozenRawCapacityMicroUsd":40}', 'personal_freeze');
    `);
    const { rows } = await db.query<WalletRow>(walletTotalsQuery(true), ['user']);
    expect(walletBreaches(rows)).toEqual({ inv2: [], inv3: [] });
    expect(walletBreaches([{ ...rows[0], raw_capacity_micro_usd: '1' }]).inv2).toHaveLength(1);
  } finally {
    await db.close();
  }
}, 30_000);

it('restores the parked checkpoint once for a wallet still in its original freeze', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE user_wallets(id text, user_id text, balance_micro_usd bigint, frozen_micro_usd bigint,
        usage_baseline_micro_usd bigint, billed_usage_before_baseline_micro_usd bigint, checkpoint_multiplier_bp bigint,
        raw_capacity_micro_usd bigint, frozen_raw_capacity_micro_usd bigint, is_active boolean default true);
      CREATE TABLE wallet_transactions(user_id text, type text, org_id text, amount_micro_usd bigint, metadata jsonb, id text, created_at timestamptz default now());
      CREATE TABLE aico_key_outbox(id text, action text, user_id text, status text, next_attempt_at timestamptz);
      INSERT INTO user_wallets VALUES ('w', 'u', 0, 100, 10, 20, 20000, 0, 0), ('x','v',0,100,0,0,10000,0,0);
      INSERT INTO wallet_transactions VALUES ('v','personal_unfreeze');
    `);
    const { rows } = await db.query<{
      id: string;
      user_id: string;
      frozen_micro_usd: number;
      capacity: number;
    }>(readFrozenCheckpoints, ['']);
    const repair = (r: (typeof rows)[number]) =>
      db.query(
        `UPDATE user_wallets SET frozen_raw_capacity_micro_usd = $4 ${matchingFrozenWallet} RETURNING frozen_raw_capacity_micro_usd`,
        [r.id, r.user_id, r.frozen_micro_usd, r.capacity],
      );
    expect(Number(rows[0].capacity)).toBe(50);
    expect((await repair(rows[0])).rows).toHaveLength(1);
    expect((await repair(rows[0])).rows).toHaveLength(0);
    expect((await repair(rows[1])).rows).toHaveLength(0);
    await db.exec(`
      UPDATE user_wallets SET balance_micro_usd = frozen_micro_usd, frozen_micro_usd = 0 WHERE id = 'x';
      UPDATE wallet_transactions SET amount_micro_usd = 100, metadata = '{"restoredRawCapacityMicroUsd":0}', id = 'restored' WHERE user_id = 'v';
    `);
    const restoredParams = ['x', 'v', 100, 100, 'sync'];
    await db.query(repairRestoredWallet, restoredParams);
    await db.query(repairRestoredWallet, restoredParams);
    expect((await db.query('SELECT action FROM aico_key_outbox')).rows).toEqual([
      { action: 'sync_user_key' },
    ]);
    expect(
      Number(
        (
          await db.query<{ capacity: string }>(
            "SELECT raw_capacity_micro_usd AS capacity FROM user_wallets WHERE id = 'x'",
          )
        ).rows[0].capacity,
      ),
    ).toBe(100);
  } finally {
    await db.close();
  }
}, 30_000);
