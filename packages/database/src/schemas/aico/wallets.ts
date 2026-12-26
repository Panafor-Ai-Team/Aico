import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import { idGenerator } from '../../utils/idGenerator';
import { createdAt, timestamptz, updatedAt } from '../_helpers';
import { users } from '../user';
import { platformAdminUsers } from './admins';
import { organizationMembers, organizations } from './organizations';

export const userWallets = pgTable(
  'user_wallets',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('userWallets'))
      .notNull()
      .primaryKey(),
    userId: text('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    balanceToman: bigint('balance_toman', { mode: 'number' }).notNull().default(0),
    balanceMicroUsd: bigint('balance_micro_usd', { mode: 'number' }).notNull().default(0),
    /** UX preference only — never authorize from this alone. personal | organization */
    preferredBillingSource: text('preferred_billing_source').notNull().default('personal'),
    preferredOrganizationId: text('preferred_organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    openrouterKeyId: text('openrouter_key_id'),
    openrouterKeyCiphertext: text('openrouter_key_ciphertext'),
    /**
     * Mint-time limit of the managed key, in RAW micro-USD (the units of
     * `usageBaselineMicroUsd`, not billed micro-USD).
     *
     * Recorded because CheapVibeCode reports only a key's *remaining* allowance:
     * spend is `managedKeyLimitMicroUsd - remaining`, and the limit is knowable
     * only to us since there is no endpoint to read it back. OpenRouter reports
     * usage directly and leaves this NULL.
     *
     * NULL means unknown, never zero — see `rawUsageFromRemaining`.
     */
    managedKeyLimitMicroUsd: bigint('managed_key_limit_micro_usd', { mode: 'number' }),
    /**
     * Raw spend on keys this wallet has already retired. A member budget keeps
     * the same fact in its checkpoint; a wallet has none, so without this a key
     * rotation (which an immutable-limit provider forces on every top-up) would
     * forget everything spent on the old key and re-grant it.
     *
     * Total raw spend is
     * `rawUsageBeforeKeyMicroUsd + (managedKeyLimitMicroUsd - remaining)`.
     */
    rawUsageBeforeKeyMicroUsd: bigint('raw_usage_before_key_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    /**
     * Which gateway minted the key held here.
     *
     * Without it a provider cutover would hand an OpenRouter secret to
     * CheapVibeCode: the key columns are non-empty, so the ensure path concludes
     * a live key already exists. A key stamped with a gateway that is no longer
     * active counts as absent — a replacement is minted from the subject's
     * *billed* balance (no money revalued) and the old key is left alive
     * upstream, which is what keeps rollback to an env change.
     *
     * NULL only on rows minted before the column existed, which can only be
     * OpenRouter; migration 0154 backfills them.
     */
    managedKeyProviderId: text('managed_key_provider_id'),
    isActive: boolean('is_active').notNull().default(true),
    /**
     * Soft-delete freeze of non-zero personal balance pending refund/recovery.
     * Restored to `balanceMicroUsd` by an explicit unfreeze — money parked here
     * is not spendable and not lost.
     */
    frozenMicroUsd: bigint('frozen_micro_usd', { mode: 'number' }).notNull().default(0),
    /**
     * AICO-184. Raw upstream spend this wallet has bought, accumulated as
     * `deposit / M_at_payment` on every top-up. `balanceMicroUsd` is what the
     * user paid; this is what it buys, so a later multiplier change cannot
     * revalue money already paid. Doubles as the OpenRouter key limit.
     */
    rawCapacityMicroUsd: bigint('raw_capacity_micro_usd', { mode: 'number' }).notNull().default(0),
    /**
     * Capacity counterpart of `frozenMicroUsd`. A freeze must move capacity out
     * alongside the balance: `rawCapacityMicroUsd` is pushed to OpenRouter as
     * the key limit, so capacity left behind on a zeroed wallet is re-granted
     * free by the next credit.
     */
    frozenRawCapacityMicroUsd: bigint('frozen_raw_capacity_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    /**
     * FIN-018. Last derived billed usage for this wallet, persisted so an
     * OpenRouter outage degrades to the last known figure instead of silently
     * reporting the full balance as spendable. Mirrors
     * `member_budgets.settled_usage_micro_usd`; never authoritative on its own —
     * the live key reading wins whenever it is available.
     */
    settledUsageMicroUsd: bigint('settled_usage_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    /**
     * Usage ledger (migration 0156). Raw spend settled against this wallet. When
     * the ledger is authoritative, spendable raw capacity is
     * `rawCapacityMicroUsd - rawUsedMicroUsd - rawHeldMicroUsd`.
     */
    rawUsedMicroUsd: bigint('raw_used_micro_usd', { mode: 'number' }).notNull().default(0),
    /** Raw micro-USD reserved by open usage holds. */
    rawHeldMicroUsd: bigint('raw_held_micro_usd', { mode: 'number' }).notNull().default(0),
    /** Number of open usage holds; capped by `AICO_LEDGER_MAX_OPEN_HOLDS`. */
    openHolds: integer('open_holds').notNull().default(0),
    lastSyncedAt: timestamptz('last_synced_at'),
    /** never | synced | degraded — mirrors `member_budgets.last_sync_status`. */
    lastSyncStatus: text('last_sync_status').notNull().default('never'),
    /** Why the figure is not trusted, when `lastSyncStatus` is `degraded`. */
    lastSyncError: text('last_sync_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('user_wallets_user_id_uidx').on(t.userId)],
);

export type UserWalletItem = typeof userWallets.$inferSelect;
export type NewUserWallet = typeof userWallets.$inferInsert;

/**
 * Hidden, platform-subsidized per-user credit bucket reserved exclusively for
 * Panayar (the in-app Inbox guide and Panayar onboarding helper).
 *
 * Completely isolated from `user_wallets`, `wallet_transactions`, and
 * organization billing/reports. Never exposed in user-facing wallet APIs.
 * Gated in raw micro-USD (`rawCapacityMicroUsd - rawUsedMicroUsd - rawHeldMicroUsd`)
 * plus an optional `maxRequests` cap under atomic ledger holds.
 */
export const panayarWallets = pgTable(
  'panayar_wallets',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('panayarWallets'))
      .notNull()
      .primaryKey(),
    userId: text('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    rawCapacityMicroUsd: bigint('raw_capacity_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    rawUsedMicroUsd: bigint('raw_used_micro_usd', { mode: 'number' }).notNull().default(0),
    rawHeldMicroUsd: bigint('raw_held_micro_usd', { mode: 'number' }).notNull().default(0),
    openHolds: integer('open_holds').notNull().default(0),
    requestCount: integer('request_count').notNull().default(0),
    maxRequests: integer('max_requests'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('panayar_wallets_user_id_uidx').on(t.userId)],
);

export type PanayarWalletItem = typeof panayarWallets.$inferSelect;
export type NewPanayarWallet = typeof panayarWallets.$inferInsert;

export const walletTransactions = pgTable(
  'wallet_transactions',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('walletTransactions'))
      .notNull()
      .primaryKey(),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    orgMemberId: text('org_member_id').references(() => organizationMembers.id, {
      onDelete: 'set null',
    }),
    /**
     * topup | manual_credit | refund | allocate | period_reservation |
     * period_settlement | period_refund | period_renewal | renewal_failure |
     * adjustment | reclaim | personal_freeze | personal_unfreeze
     */
    type: text('type').notNull(),
    /** No default (the column never had one in the database): every insert must state it. */
    amountToman: bigint('amount_toman', { mode: 'number' }).notNull(),
    amountMicroUsd: bigint('amount_micro_usd', { mode: 'number' }).notNull().default(0),
    /**
     * Wallet balance snapshot for audit trail (FIN-005).
     * Org txs → organization wallet; personal txs → user wallet.
     */
    balanceBeforeMicroUsd: bigint('balance_before_micro_usd', { mode: 'number' }),
    balanceAfterMicroUsd: bigint('balance_after_micro_usd', { mode: 'number' }),
    balanceBeforeToman: bigint('balance_before_toman', { mode: 'number' }),
    balanceAfterToman: bigint('balance_after_toman', { mode: 'number' }),
    /** Toman per 1 USD at conversion time (integer). */
    fxRateTomanPerUsd: bigint('fx_rate_toman_per_usd', { mode: 'number' }),
    renewalBatchId: text('renewal_batch_id'),
    gatewayRefId: text('gateway_ref_id'),
    description: text('description'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}),
    createdByUserId: text('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdByAdminId: text('created_by_admin_id').references(() => platformAdminUsers.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index('wallet_transactions_org_id_idx').on(t.orgId),
    index('wallet_transactions_user_id_idx').on(t.userId),
    index('wallet_transactions_created_at_idx').on(t.createdAt),
    index('wallet_transactions_renewal_batch_id_idx').on(t.renewalBatchId),
    /** FIN-003: optional client idempotency key for credit / allocate mutations. */
    uniqueIndex('wallet_transactions_gateway_ref_uidx')
      .on(t.gatewayRefId)
      .where(sql`${t.gatewayRefId} IS NOT NULL`),
  ],
);

export type WalletTransactionItem = typeof walletTransactions.$inferSelect;
export type NewWalletTransaction = typeof walletTransactions.$inferInsert;
