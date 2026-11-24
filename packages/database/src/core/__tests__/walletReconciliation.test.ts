// @vitest-environment node
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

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
