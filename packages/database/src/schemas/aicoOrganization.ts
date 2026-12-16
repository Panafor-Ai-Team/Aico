import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import { createNanoId, generatePublicCode, idGenerator } from '../utils/idGenerator';
import { createdAt, timestamptz, updatedAt } from './_helpers';
import { users } from './user';

/**
 * Aico organizations — wallets use integer minor units:
 * - Toman: bigint Toman
 * - USD: bigint micro-USD (1 USD = 1_000_000)
 */

export const organizations = pgTable(
  'organizations',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('organizations'))
      .notNull()
      .primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    publicCode: text('public_code')
      .$defaultFn(() => generatePublicCode('ORG'))
      .notNull(),
    ownerUserId: text('owner_user_id')
      .references(() => users.id, { onDelete: 'restrict' })
      .notNull(),
    walletBalanceToman: bigint('wallet_balance_toman', { mode: 'number' }).notNull().default(0),
    /** Allocatable balance in micro-USD. */
    walletBalanceMicroUsd: bigint('wallet_balance_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    /** active | suspended | deleted */
    status: text('status').notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('organizations_slug_idx').on(t.slug),
    uniqueIndex('organizations_public_code_uidx').on(t.publicCode),
    index('organizations_owner_user_id_idx').on(t.ownerUserId),
    index('organizations_status_idx').on(t.status),
  ],
);

export type OrganizationItem = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;

export const organizationMembers = pgTable(
  'organization_members',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('organizationMembers'))
      .notNull()
      .primaryKey(),
    orgId: text('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: text('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    /** owner | admin | member */
    role: text('role').notNull().default('member'),
    /**
     * invited | active | disabled | revocation_pending | left
     * At most one `active` membership per user platform-wide.
     */
    status: text('status').notNull().default('invited'),
    invitedByUserId: text('invited_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    joinedAt: timestamptz('joined_at'),
    leftAt: timestamptz('left_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('organization_members_org_user_uidx').on(t.orgId, t.userId),
    index('organization_members_user_id_idx').on(t.userId),
    index('organization_members_org_id_idx').on(t.orgId),
    uniqueIndex('organization_members_unique_active_owner_idx')
      .on(t.orgId)
      .where(sql`${t.role} = 'owner' AND ${t.status} = 'active'`),
    /** Platform-wide: a user may have at most one active organization membership. */
    uniqueIndex('organization_members_unique_active_user_idx')
      .on(t.userId)
      .where(sql`${t.status} = 'active'`),
  ],
);

export type OrganizationMemberItem = typeof organizationMembers.$inferSelect;
export type NewOrganizationMember = typeof organizationMembers.$inferInsert;

export const organizationTeams = pgTable(
  'organization_teams',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('organizationTeams'))
      .notNull()
      .primaryKey(),
    orgId: text('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('organization_teams_org_slug_uidx').on(t.orgId, t.slug),
    index('organization_teams_org_id_idx').on(t.orgId),
    uniqueIndex('organization_teams_unique_default_idx')
      .on(t.orgId)
      .where(sql`${t.isDefault} = true`),
  ],
);

export type OrganizationTeamItem = typeof organizationTeams.$inferSelect;
export type NewOrganizationTeam = typeof organizationTeams.$inferInsert;

export const organizationTeamMembers = pgTable(
  'organization_team_members',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('organizationTeamMembers'))
      .notNull()
      .primaryKey(),
    teamId: text('team_id')
      .references(() => organizationTeams.id, { onDelete: 'cascade' })
      .notNull(),
    orgMemberId: text('org_member_id')
      .references(() => organizationMembers.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('organization_team_members_team_member_uidx').on(t.teamId, t.orgMemberId),
    uniqueIndex('organization_team_members_member_uidx').on(t.orgMemberId),
    index('organization_team_members_team_id_idx').on(t.teamId),
  ],
);

export type OrganizationTeamMemberItem = typeof organizationTeamMembers.$inferSelect;
export type NewOrganizationTeamMember = typeof organizationTeamMembers.$inferInsert;

export const organizationInvites = pgTable(
  'organization_invites',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('organizationInvites'))
      .notNull()
      .primaryKey(),
    orgId: text('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    /** phone | email | public_code — at least one identifier binding required at accept time */
    identifierType: text('identifier_type').notNull(),
    identifierValue: text('identifier_value').notNull(),
    /** admin | member */
    role: text('role').notNull().default('member'),
    token: text('token')
      .$defaultFn(() => createNanoId(32)())
      .notNull(),
    /** pending | accepted | expired | revoked | rejected */
    status: text('status').notNull().default('pending'),
    invitedByUserId: text('invited_by_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('organization_invites_token_uidx').on(t.token),
    index('organization_invites_org_id_idx').on(t.orgId),
    index('organization_invites_identifier_idx').on(t.identifierType, t.identifierValue),
  ],
);

export type OrganizationInviteItem = typeof organizationInvites.$inferSelect;
export type NewOrganizationInvite = typeof organizationInvites.$inferInsert;

export const platformAdmins = pgTable(
  'platform_admins',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('platformAdmins'))
      .notNull()
      .primaryKey(),
    userId: text('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('platform_admins_user_id_uidx').on(t.userId)],
);

export type PlatformAdminItem = typeof platformAdmins.$inferSelect;
export type NewPlatformAdmin = typeof platformAdmins.$inferInsert;

/**
 * Operator identity for the control-plane admin (adchat).
 * Email is unique among operators only — it may match a chat `users.email`
 * with a different password.
 */
export const platformAdminUsers = pgTable(
  'platform_admin_users',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('platformAdminUsers'))
      .notNull()
      .primaryKey(),
    email: text('email').notNull(),
    name: text('name'),
    passwordHash: text('password_hash').notNull(),
    banned: boolean('banned').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('platform_admin_users_email_uidx').on(t.email)],
);

export type PlatformAdminUserItem = typeof platformAdminUsers.$inferSelect;
export type NewPlatformAdminUser = typeof platformAdminUsers.$inferInsert;

export const platformAdminSessions = pgTable(
  'platform_admin_sessions',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('platformAdminSessions'))
      .notNull()
      .primaryKey(),
    adminUserId: text('admin_user_id')
      .references(() => platformAdminUsers.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('platform_admin_sessions_token_hash_uidx').on(t.tokenHash),
    index('platform_admin_sessions_admin_user_id_idx').on(t.adminUserId),
    index('platform_admin_sessions_expires_at_idx').on(t.expiresAt),
  ],
);

export type PlatformAdminSessionItem = typeof platformAdminSessions.$inferSelect;
export type NewPlatformAdminSession = typeof platformAdminSessions.$inferInsert;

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

export const modelAccessRules = pgTable(
  'model_access_rules',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('modelAccessRules'))
      .notNull()
      .primaryKey(),
    orgId: text('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    scope: text('scope').notNull(),
    orgMemberId: text('org_member_id').references(() => organizationMembers.id, {
      onDelete: 'cascade',
    }),
    teamId: text('team_id').references(() => organizationTeams.id, { onDelete: 'cascade' }),
    modelId: text('model_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('model_access_rules_org_id_idx').on(t.orgId),
    index('model_access_rules_org_member_id_idx').on(t.orgMemberId),
    index('model_access_rules_team_id_idx').on(t.teamId),
  ],
);

export type ModelAccessRuleItem = typeof modelAccessRules.$inferSelect;
export type NewModelAccessRule = typeof modelAccessRules.$inferInsert;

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

/** Durable outbox for OpenRouter key disable/reclaim after local access removal. */
export const aicoKeyOutbox = pgTable(
  'aico_key_outbox',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('keyOutbox'))
      .notNull()
      .primaryKey(),
    /** disable_member_key | reclaim_member | disable_user_key | disable_trial_keys | sync_user_key | shrink_user_key | sync_member_key */
    action: text('action').notNull(),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'set null' }),
    orgMemberId: text('org_member_id').references(() => organizationMembers.id, {
      onDelete: 'set null',
    }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    openrouterKeyId: text('openrouter_key_id'),
    /**
     * pending | processing | succeeded | failed | unsupported | superseded.
     * `unsupported` is written by `processKeyOutbox` for a job the provider can
     * never perform (terminal, not a failure). `superseded` is set by ops on a
     * `failed` row whose budget was renewed after the row was queued; nothing
     * in the code writes it, and key hygiene ignores it.
     */
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamptz('next_attempt_at').notNull(),
    lastError: text('last_error'),
    alertedAt: timestamptz('alerted_at'),
    payload: jsonb('payload').$type<Record<string, unknown>>().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('aico_key_outbox_status_next_attempt_idx').on(t.status, t.nextAttemptAt),
    index('aico_key_outbox_org_member_id_idx').on(t.orgMemberId),
  ],
);

export type AicoKeyOutboxItem = typeof aicoKeyOutbox.$inferSelect;
export type NewAicoKeyOutbox = typeof aicoKeyOutbox.$inferInsert;

/** Soft-deleted account tombstones (restricted super-admin visibility). */
export const aicoAccountTombs = pgTable(
  'aico_account_tombs',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('accountTombs'))
      .notNull()
      .primaryKey(),
    /** Original user id (row may be anonymized/disabled). */
    userId: text('user_id').notNull(),
    anonymizedEmailFingerprint: text('anonymized_email_fingerprint'),
    anonymizedPhoneFingerprint: text('anonymized_phone_fingerprint'),
    frozenPersonalMicroUsd: bigint('frozen_personal_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    deletedAt: timestamptz('deleted_at').notNull(),
    deletedByUserId: text('deleted_by_user_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('aico_account_tombs_user_id_uidx').on(t.userId),
    index('aico_account_tombs_deleted_at_idx').on(t.deletedAt),
  ],
);

export type AicoAccountTombItem = typeof aicoAccountTombs.$inferSelect;
export type NewAicoAccountTomb = typeof aicoAccountTombs.$inferInsert;

export const usageLogs = pgTable(
  'usage_logs',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('usageLogs'))
      .notNull()
      .primaryKey(),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    orgMemberId: text('org_member_id').references(() => organizationMembers.id, {
      onDelete: 'cascade',
    }),
    userId: text('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    /** personal | organization */
    billingSource: text('billing_source').notNull().default('personal'),
    modelId: text('model_id').notNull(),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    totalTokens: integer('total_tokens').notNull().default(0),
    /** Locally observed cost (micro-USD); may be pending. */
    costMicroUsd: bigint('cost_micro_usd', { mode: 'number' }).notNull().default(0),
    /** Usage multiplier (basis points) in force when this row was recorded. */
    multiplierBp: bigint('multiplier_bp', { mode: 'number' }).notNull().default(12_000),
    /**
     * pending | synchronized | estimated | released | stale | failed
     *
     * `estimated`: a ledger hold settled without measured usage and was charged
     * the hold. `released`: the upstream rejected the request and it cost 0.
     */
    settlementStatus: text('settlement_status').notNull().default('pending'),
    /** The usage hold this row settles; unique so a retried settle logs once. */
    holdId: text('hold_id'),
    createdAt: createdAt(),
  },
  (t) => [
    index('usage_logs_org_id_idx').on(t.orgId),
    index('usage_logs_org_member_id_idx').on(t.orgMemberId),
    index('usage_logs_user_id_idx').on(t.userId),
    index('usage_logs_created_at_idx').on(t.createdAt),
    uniqueIndex('usage_logs_hold_id_unique').on(t.holdId),
  ],
);

export type UsageLogItem = typeof usageLogs.$inferSelect;
export type NewUsageLog = typeof usageLogs.$inferInsert;

/**
 * One reservation of spend for one managed upstream call (migration 0156).
 *
 * `enforce` holds move money: placing one increments the subject's held
 * counters under a conditional UPDATE, settling it moves the actual charge into
 * used. `shadow` holds only record what enforce would have done.
 */
export const usageHolds = pgTable(
  'usage_holds',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('usageHolds'))
      .notNull()
      .primaryKey(),
    /** shadow | enforce */
    mode: text('mode').notNull(),
    /** wallet | budget */
    subjectType: text('subject_type').notNull(),
    userId: text('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    orgId: text('org_id'),
    orgMemberId: text('org_member_id').references(() => organizationMembers.id, {
      onDelete: 'cascade',
    }),
    budgetId: text('budget_id'),
    /** `member_budgets.ledger_epoch` when the hold was placed. */
    budgetEpoch: integer('budget_epoch'),
    /** personal | organization */
    billingSource: text('billing_source').notNull(),
    /** chat | object | embeddings | image | video | tts | transcribe */
    operation: text('operation').notNull(),
    modelId: text('model_id').notNull(),
    pricedModelId: text('priced_model_id'),
    resolvedModelId: text('resolved_model_id'),
    /** raw (wallet) | billed (budget) — the unit the subject is gated in. */
    unit: text('unit').notNull(),
    /** Platform multiplier in force when the hold was placed. */
    multiplierBp: integer('multiplier_bp').notNull(),
    modelMultiplierBp: integer('model_multiplier_bp').notNull().default(10_000),
    estInputTokens: integer('est_input_tokens').notNull().default(0),
    maxOutputTokens: integer('max_output_tokens').notNull().default(0),
    holdRawMicroUsd: bigint('hold_raw_micro_usd', { mode: 'number' }).notNull().default(0),
    /** `holdRawMicroUsd` with the platform multiplier applied. */
    holdMicroUsd: bigint('hold_micro_usd', { mode: 'number' }).notNull().default(0),
    /** open | settled | expired */
    status: text('status').notNull().default('open'),
    /** usage | released_rejected | estimate_no_usage | estimate_error | estimate_aborted | expired | not_metered */
    settleReason: text('settle_reason'),
    wouldRefuse: boolean('would_refuse').notNull().default(false),
    /** funds | concurrency | inactive | renewal_blocked | not_found | pricing | not_metered */
    refuseReason: text('refuse_reason'),
    promptTokens: integer('prompt_tokens'),
    completionTokens: integer('completion_tokens'),
    reasoningTokens: integer('reasoning_tokens'),
    totalTokens: integer('total_tokens'),
    rawCostMicroUsd: bigint('raw_cost_micro_usd', { mode: 'number' }),
    chargedRawMicroUsd: bigint('charged_raw_micro_usd', { mode: 'number' }),
    chargedMicroUsd: bigint('charged_micro_usd', { mode: 'number' }),
    createdAt: createdAt(),
    expiresAt: timestamptz('expires_at').notNull(),
    settledAt: timestamptz('settled_at'),
  },
  (t) => [
    index('usage_holds_status_expires_at_idx').on(t.status, t.expiresAt),
    index('usage_holds_user_id_status_idx').on(t.userId, t.status),
    index('usage_holds_org_member_id_status_idx').on(t.orgMemberId, t.status),
    index('usage_holds_budget_id_status_idx').on(t.budgetId, t.status),
    index('usage_holds_settled_at_idx').on(t.settledAt),
    index('usage_holds_created_at_idx').on(t.createdAt),
  ],
);

export type UsageHoldItem = typeof usageHolds.$inferSelect;
export type NewUsageHold = typeof usageHolds.$inferInsert;

/**
 * Single-row (`id = 'default'`) control state for the usage ledger: the
 * emergency pause, the cutover snapshot progress, and the shared-key float.
 */
export const aicoLedgerState = pgTable('aico_ledger_state', {
  id: text('id').notNull().primaryKey(),
  /** Refuses all managed traffic, renewals and key outbox work within ~5s. */
  paused: boolean('paused').notNull().default(false),
  /** First time enforce became authoritative; never cleared by the app. */
  enforceStartedAt: timestamptz('enforce_started_at'),
  snapshotCompletedAt: timestamptz('snapshot_completed_at'),
  snapshotWalletsCursor: text('snapshot_wallets_cursor'),
  snapshotWalletsDoneAt: timestamptz('snapshot_wallets_done_at'),
  snapshotBudgetsCursor: text('snapshot_budgets_cursor'),
  snapshotBudgetsDoneAt: timestamptz('snapshot_budgets_done_at'),
  floatRawMicroUsd: bigint('float_raw_micro_usd', { mode: 'number' }),
  floatReadAt: timestamptz('float_read_at'),
  floatRefreshClaimedAt: timestamptz('float_refresh_claimed_at'),
  reconcileFloatRawMicroUsd: bigint('reconcile_float_raw_micro_usd', { mode: 'number' }),
  reconcileReadAt: timestamptz('reconcile_read_at'),
  updatedAt: updatedAt(),
});

export type AicoLedgerStateItem = typeof aicoLedgerState.$inferSelect;
export type NewAicoLedgerState = typeof aicoLedgerState.$inferInsert;

export const platformTrialConfig = pgTable('platform_trial_config', {
  id: text('id').notNull().primaryKey().default('default'),
  /**
   * Product default: Trial stays disabled. `max_requests` is enforced atomically per
   * managed call (AICO-P1-010); production also hard-rejects regardless of this flag.
   */
  enabled: boolean('enabled').notNull().default(false),
  durationDays: integer('duration_days').notNull().default(3),
  allowedModelIds: text('allowed_model_ids').notNull().default('[]'),
  maxRequests: integer('max_requests'),
  trialBudgetMicroUsd: bigint('trial_budget_micro_usd', { mode: 'number' })
    .notNull()
    .default(1_000_000),
  updatedByUserId: text('updated_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type PlatformTrialConfigItem = typeof platformTrialConfig.$inferSelect;
export type NewPlatformTrialConfig = typeof platformTrialConfig.$inferInsert;

/**
 * Platform FX rate (toman per 1 USD). Single-row config edited by platform admins.
 * Credits / topups use this rate — not a live market feed.
 */
export const platformFxConfig = pgTable('platform_fx_config', {
  id: text('id').notNull().primaryKey().default('default'),
  /** Integer toman per 1 USD (e.g. 187400). */
  tomanPerUsd: bigint('toman_per_usd', { mode: 'number' }).notNull().default(187_400),
  updatedByUserId: text('updated_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type PlatformFxConfigItem = typeof platformFxConfig.$inferSelect;
export type NewPlatformFxConfig = typeof platformFxConfig.$inferInsert;

/**
 * Platform usage multiplier (AICO-180), keyed by managed provider (AICO-186).
 * Edited by platform admins. Everything the user sees is raw upstream cost x
 * this multiplier; changes apply to new requests only (wallets and member
 * budgets carry a usage checkpoint recording the rate money was bought at).
 *
 * `id` is the managed provider id — `openrouter` (1.20x) or `cheapvibecode`
 * (1.25x). The legacy `'default'` row is retained as the fallback for a
 * deployment whose provider has no row of its own.
 */
export const platformUsageMultiplierConfig = pgTable('platform_usage_multiplier_config', {
  id: text('id').notNull().primaryKey().default('default'),
  /** Multiplier in basis points (12000 = 1.20x). Band enforced at 10000-30000. */
  multiplierBp: bigint('multiplier_bp', { mode: 'number' }).notNull().default(12_000),
  updatedByUserId: text('updated_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type PlatformUsageMultiplierConfigItem = typeof platformUsageMultiplierConfig.$inferSelect;
export type NewPlatformUsageMultiplierConfig = typeof platformUsageMultiplierConfig.$inferInsert;

/**
 * Per-model coefficient overrides (AICO-187). No longer applied to any price and
 * no longer editable: coefficients come only from the upstream catalog sync.
 * The table is kept so the change stays reversible; the notes below describe
 * its original role.
 *
 * Kept out of `openrouterModelCatalog` on purpose: `replaceCatalog` rewrites
 * `pricing` and `payload` from the upstream snapshot on every sync, drops rows
 * for models that disappear, and truncates on an empty snapshot — an override
 * stored there would not survive a cron run.
 *
 * An override corrects a *published* coefficient we have measured to be wrong
 * (CheapVibeCode bills some models for reasoning tokens twice, and nothing in
 * `/v1/models` flags which). It moves the price in the model picker and the
 * per-message cost estimate ONLY. It deliberately does not move the wallet
 * debit, which is derived from the upstream key's balance delta and is
 * aggregate rather than per-model — so an override makes display agree with
 * what is actually charged instead of diverging from it. Do not "fix" this by
 * wiring it into the debit path.
 */
export const platformModelMultiplierOverrides = pgTable(
  'platform_model_multiplier_overrides',
  {
    /** Managed provider id, matching `platform_usage_multiplier_config.id`. */
    providerId: text('provider_id').notNull(),
    /** Upstream model id as it appears in the catalog, e.g. `deepseek-v4.1-flash`. */
    modelId: text('model_id').notNull(),
    /** Effective coefficient in basis points (10000 = 1.00x). Band 1000-100000. */
    multiplierBp: bigint('multiplier_bp', { mode: 'number' }).notNull(),
    /** Why the override exists, e.g. "measured x0.433 vs published x0.3". */
    note: text('note'),
    /**
     * A `users.id`, mirroring `platform_usage_multiplier_config`. Do NOT write
     * `ctx.adminId` here — that is a `platform_admin_users.id` and would violate
     * this FK at runtime. Admin attribution lives in `aico_security_events`
     * (`actorAdminId`), which the edit procedures already record.
     */
    updatedByUserId: text('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({
      columns: [t.providerId, t.modelId],
      name: 'platform_model_multiplier_overrides_pk',
    }),
    index('platform_model_multiplier_overrides_provider_idx').on(t.providerId),
  ],
);

export type PlatformModelMultiplierOverrideItem =
  typeof platformModelMultiplierOverrides.$inferSelect;
export type NewPlatformModelMultiplierOverride =
  typeof platformModelMultiplierOverrides.$inferInsert;

export const userTrials = pgTable(
  'user_trials',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('userTrials'))
      .notNull()
      .primaryKey(),
    userId: text('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    startedAt: timestamptz('started_at').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    status: text('status').notNull().default('active'),
    phoneFingerprint: text('phone_fingerprint').notNull(),
    requestCount: integer('request_count').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('user_trials_user_id_uidx').on(t.userId),
    uniqueIndex('user_trials_phone_fingerprint_uidx').on(t.phoneFingerprint),
    index('user_trials_status_idx').on(t.status),
  ],
);

export type UserTrialItem = typeof userTrials.$inferSelect;
export type NewUserTrial = typeof userTrials.$inferInsert;

export const trialAbuseBlocklist = pgTable(
  'trial_abuse_blocklist',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('trialAbuseBlocklist'))
      .notNull()
      .primaryKey(),
    fingerprintType: text('fingerprint_type').notNull(),
    fingerprintValue: text('fingerprint_value').notNull(),
    reason: text('reason'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('trial_abuse_blocklist_type_value_uidx').on(t.fingerprintType, t.fingerprintValue),
  ],
);

export type TrialAbuseBlocklistItem = typeof trialAbuseBlocklist.$inferSelect;
export type NewTrialAbuseBlocklist = typeof trialAbuseBlocklist.$inferInsert;

export const aicoUserPublicIds = pgTable(
  'aico_user_public_ids',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('userPublicIds'))
      .notNull()
      .primaryKey(),
    userId: text('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    publicCode: text('public_code')
      .$defaultFn(() => generatePublicCode('USR'))
      .notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('aico_user_public_ids_user_id_uidx').on(t.userId),
    uniqueIndex('aico_user_public_ids_public_code_uidx').on(t.publicCode),
  ],
);

export type AicoUserPublicIdItem = typeof aicoUserPublicIds.$inferSelect;
export type NewAicoUserPublicId = typeof aicoUserPublicIds.$inferInsert;

export const openrouterModelCatalog = pgTable(
  'openrouter_model_catalog',
  {
    id: text('id').notNull().primaryKey(),
    displayName: text('display_name'),
    description: text('description'),
    enabled: boolean('enabled').notNull().default(false),
    type: varchar('type', { length: 20 }).notNull().default('chat'),
    contextWindowTokens: integer('context_window_tokens'),
    pricing: jsonb('pricing'),
    abilities: jsonb('abilities').default({}),
    settings: jsonb('settings').default({}),
    releasedAt: varchar('released_at', { length: 10 }),
    payload: jsonb('payload').notNull().default({}),
    syncedAt: timestamptz('synced_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('openrouter_model_catalog_enabled_idx').on(t.enabled)],
);

export type OpenrouterModelCatalogItem = typeof openrouterModelCatalog.$inferSelect;
export type NewOpenrouterModelCatalog = typeof openrouterModelCatalog.$inferInsert;

export const openrouterModelSyncState = pgTable('openrouter_model_sync_state', {
  id: text('id').notNull().primaryKey().default('default'),
  lastSyncedAt: timestamptz('last_synced_at'),
  lastStatus: text('last_status').notNull().default('never'),
  lastError: text('last_error'),
  modelCount: integer('model_count').notNull().default(0),
  lastTriggeredBy: text('last_triggered_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type OpenrouterModelSyncStateItem = typeof openrouterModelSyncState.$inferSelect;
export type NewOpenrouterModelSyncState = typeof openrouterModelSyncState.$inferInsert;

/** Append-only history of OpenRouter catalog sync runs (added/removed model ids). */
export const openrouterModelSyncRuns = pgTable(
  'openrouter_model_sync_runs',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('orSyncRuns', 12))
      .notNull()
      .primaryKey(),
    status: text('status').notNull(),
    triggeredBy: text('triggered_by'),
    modelCount: integer('model_count').notNull().default(0),
    addedModelIds: jsonb('added_model_ids').$type<string[]>().notNull().default([]),
    removedModelIds: jsonb('removed_model_ids').$type<string[]>().notNull().default([]),
    error: text('error'),
    syncedAt: timestamptz('synced_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('openrouter_model_sync_runs_synced_at_idx').on(t.syncedAt)],
);

export type OpenrouterModelSyncRunItem = typeof openrouterModelSyncRuns.$inferSelect;
export type NewOpenrouterModelSyncRun = typeof openrouterModelSyncRuns.$inferInsert;

/** Master OpenRouter monitoring snapshot (never fabricate zero when unknown). */
export const aicoMasterMonitorState = pgTable('aico_master_monitor_state', {
  id: text('id').notNull().primaryKey().default('default'),
  /** known | unknown | stale | error */
  status: text('status').notNull().default('unknown'),
  availableCreditMicroUsd: bigint('available_credit_micro_usd', { mode: 'number' }),
  observedBurnMicroUsdPerDay: bigint('observed_burn_micro_usd_per_day', { mode: 'number' }),
  lowCreditThresholdMicroUsd: bigint('low_credit_threshold_micro_usd', { mode: 'number' })
    .notNull()
    .default(100_000_000),
  projectedExhaustionAt: timestamptz('projected_exhaustion_at'),
  lastSuccessfulCheckAt: timestamptz('last_successful_check_at'),
  lastError: text('last_error'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type AicoMasterMonitorStateItem = typeof aicoMasterMonitorState.$inferSelect;
export type NewAicoMasterMonitorState = typeof aicoMasterMonitorState.$inferInsert;

/**
 * Aico security audit trail for platform/org/billing/key mutations (MON-002).
 * Do not store secrets (OTP, API keys, full phones) in metadata.
 */
export const aicoSecurityAuditLogs = pgTable(
  'aico_security_audit_logs',
  {
    id: text('id')
      .$defaultFn(() => createNanoId(16)())
      .notNull()
      .primaryKey(),
    actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorAdminId: text('actor_admin_id').references(() => platformAdminUsers.id, {
      onDelete: 'set null',
    }),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    organizationId: text('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    /** success | failure */
    result: text('result').notNull().default('success'),
    /** trpc | job | auth | system */
    source: text('source').notNull().default('trpc'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('aico_security_audit_logs_action_idx').on(t.action),
    index('aico_security_audit_logs_organization_id_idx').on(t.organizationId),
    index('aico_security_audit_logs_actor_user_id_idx').on(t.actorUserId),
    index('aico_security_audit_logs_actor_admin_id_idx').on(t.actorAdminId),
    index('aico_security_audit_logs_created_at_idx').on(t.createdAt),
  ],
);

export type AicoSecurityAuditLogItem = typeof aicoSecurityAuditLogs.$inferSelect;
export type NewAicoSecurityAuditLog = typeof aicoSecurityAuditLogs.$inferInsert;

/** Dedupe / cooldown state for ops security alerts (MON-003). */
export const aicoSecurityAlertState = pgTable('aico_security_alert_state', {
  id: text('id').notNull().primaryKey(),
  lastAlertedAt: timestamptz('last_alerted_at'),
  hitCount: integer('hit_count').notNull().default(0),
  updatedAt: updatedAt(),
});

export type AicoSecurityAlertStateItem = typeof aicoSecurityAlertState.$inferSelect;
export type NewAicoSecurityAlertState = typeof aicoSecurityAlertState.$inferInsert;

/** One status of a reconciliation check or run, worst-wins when aggregated. */
export type AicoReconciliationStatus = 'critical' | 'error' | 'ok' | 'warn';

/** One check's verdict. Ids and amounts only — never a key secret. */
export interface AicoReconciliationCheck {
  /** Offending subjects, capped; each is a short human-readable line. */
  details: string[];
  id: string;
  status: AicoReconciliationStatus;
  /** Headline figures the admin panel renders (micro-USD unless named). */
  values: Record<string, number | string | null>;
}

/**
 * Books-balance checks (ledger chain, float vs promised limits, stored vs live
 * key limits, key hygiene), run on a cron and by the admin's "Run now".
 */
export const aicoReconciliationRuns = pgTable(
  'aico_reconciliation_runs',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('reconciliationRuns'))
      .notNull()
      .primaryKey(),
    /** cron | manual */
    trigger: text('trigger').notNull(),
    status: text('status').$type<AicoReconciliationStatus>().notNull(),
    checks: jsonb('checks').$type<AicoReconciliationCheck[]>().notNull().default([]),
    error: text('error'),
    triggeredByAdminId: text('triggered_by_admin_id').references(() => platformAdminUsers.id, {
      onDelete: 'set null',
    }),
    startedAt: timestamptz('started_at').notNull().defaultNow(),
    finishedAt: timestamptz('finished_at'),
  },
  (t) => [index('aico_reconciliation_runs_started_at_idx').on(t.startedAt)],
);

export type AicoReconciliationRunItem = typeof aicoReconciliationRuns.$inferSelect;
export type NewAicoReconciliationRun = typeof aicoReconciliationRuns.$inferInsert;
