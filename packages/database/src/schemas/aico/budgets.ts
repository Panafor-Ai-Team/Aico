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
import { organizationMembers, organizations } from './organizations';

/**
 * Per-member prepaid period budgets.
 * OpenRouter key stays stable across renewals; limit_reset mirrors period.
 */
export const memberBudgets = pgTable(
  'member_budgets',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('memberBudgets'))
      .notNull()
      .primaryKey(),
    /**
     * Denormalized tenant key (TENANT-003). Always match with orgMemberId so
     * budget/key helpers can enforce `WHERE org_id = ? AND org_member_id = ?`.
     */
    orgId: text('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    orgMemberId: text('org_member_id')
      .references(() => organizationMembers.id, { onDelete: 'cascade' })
      .notNull(),
    // Null on legacy rows until the base is known. A renewal override is not a base.
    baseAmountMicroUsd: bigint('base_amount_micro_usd', { mode: 'number' }),
    temporaryMicroUsd: bigint('temporary_micro_usd', { mode: 'number' }),
    grantRevision: integer('grant_revision').default(0).notNull(),
    /** Funded current cycle amount. Also the default renewal unless overridden. */
    periodAmountMicroUsd: bigint('period_amount_micro_usd', { mode: 'number' }).notNull(),
    /** Unfunded renewal default after a one-cycle adjustment. Pending funds take priority. */
    renewalAmountMicroUsd: bigint('renewal_amount_micro_usd', { mode: 'number' }),
    /** Product periods: daily | weekly | monthly. Legacy `total` grandfathered until reclaim. */
    period: text('period').notNull().default('total'),
    /** OpenRouter limit_reset mirror: daily | weekly | monthly | null */
    openrouterLimitReset: text('openrouter_limit_reset'),
    currentPeriodStart: timestamptz('current_period_start'),
    currentPeriodEnd: timestamptz('current_period_end'),
    nextRenewalAt: timestamptz('next_renewal_at'),
    /** active | renewal_pending | renewal_failed | disabled | settled */
    renewalStatus: text('renewal_status').notNull().default('active'),
    reservedMicroUsd: bigint('reserved_micro_usd', { mode: 'number' }).notNull().default(0),
    settledUsageMicroUsd: bigint('settled_usage_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    /**
     * AICO-180 usage-multiplier checkpoint, scoped to the current cycle.
     * Renewal zeroes these alongside `settledUsageMicroUsd`.
     */
    usageBaselineMicroUsd: bigint('usage_baseline_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    billedUsageBeforeBaselineMicroUsd: bigint('billed_usage_before_baseline_micro_usd', {
      mode: 'number',
    })
      .notNull()
      .default(0),
    checkpointMultiplierBp: bigint('checkpoint_multiplier_bp', { mode: 'number' })
      .notNull()
      .default(12_000),
    refundedMicroUsd: bigint('refunded_micro_usd', { mode: 'number' }).notNull().default(0),
    /** Pending period change applied at next renewal boundary. */
    pendingPeriod: text('pending_period'),
    pendingPeriodAmountMicroUsd: bigint('pending_period_amount_micro_usd', { mode: 'number' }),
    openrouterKeyId: text('openrouter_key_id'),
    /** AES-GCM ciphertext (KeyVaultsGateKeeper); never returned to SPA. */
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
    /**
     * Usage ledger (migration 0156). Billed micro-USD reserved by open holds in
     * this cycle; always 0 while `AICO_BILLING_LEDGER_MODE` is not `enforce`.
     */
    heldMicroUsd: bigint('held_micro_usd', { mode: 'number' }).notNull().default(0),
    /**
     * What ledger closes (renewal, reclaim) withheld for holds still open at
     * the close. A late settle of such a hold draws it down and returns what
     * the hold did not use to the org. Never above the sum of those holds.
     */
    closedHoldPoolMicroUsd: bigint('closed_hold_pool_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    /** Number of open usage holds; capped by `AICO_LEDGER_MAX_OPEN_HOLDS`. */
    openHolds: integer('open_holds').notNull().default(0),
    /**
     * Bumped wherever a cycle ends: renewal, a ledger reclaim, and a revived
     * budget. A hold records the epoch it was placed in; its charge and its
     * release from `held_micro_usd` / `open_holds` apply only while the epoch
     * still matches, so a hold straddling a close never charges or frees the
     * next cycle. What the close withheld for it is in
     * `closed_hold_pool_micro_usd`.
     */
    ledgerEpoch: integer('ledger_epoch').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    lastSyncedAt: timestamptz('last_synced_at'),
    lastSyncStatus: text('last_sync_status').notNull().default('never'),
    lastSyncError: text('last_sync_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('member_budgets_org_member_uidx').on(t.orgMemberId),
    // Renewal refunds each budget from its key's remaining allowance, so two
    // budgets on one key would refund the same money twice.
    uniqueIndex('member_budgets_openrouter_key_id_uidx')
      .on(t.openrouterKeyId)
      .where(sql`${t.openrouterKeyId} IS NOT NULL`),
    index('member_budgets_org_id_idx').on(t.orgId),
    index('member_budgets_next_renewal_at_idx').on(t.nextRenewalAt),
    index('member_budgets_renewal_status_idx').on(t.renewalStatus),
  ],
);

export type MemberBudgetItem = typeof memberBudgets.$inferSelect;
export type NewMemberBudget = typeof memberBudgets.$inferInsert;

/** Idempotent all-or-none org renewal batches. */
export const aicoRenewalBatches = pgTable(
  'aico_renewal_batches',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('renewalBatches'))
      .notNull()
      .primaryKey(),
    orgId: text('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    /** Unique natural key: org + UTC period boundary timestamp iso */
    batchKey: text('batch_key').notNull(),
    /** pending | funded | failed | settled */
    status: text('status').notNull().default('pending'),
    grossRequiredMicroUsd: bigint('gross_required_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    refundedMicroUsd: bigint('refunded_micro_usd', { mode: 'number' }).notNull().default(0),
    shortfallMicroUsd: bigint('shortfall_micro_usd', { mode: 'number' }).notNull().default(0),
    memberBudgetIds: jsonb('member_budget_ids').$type<string[]>().notNull().default([]),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('aico_renewal_batches_batch_key_uidx').on(t.batchKey),
    index('aico_renewal_batches_org_id_idx').on(t.orgId),
    index('aico_renewal_batches_status_idx').on(t.status),
  ],
);

export type AicoRenewalBatchItem = typeof aicoRenewalBatches.$inferSelect;
export type NewAicoRenewalBatch = typeof aicoRenewalBatches.$inferInsert;
