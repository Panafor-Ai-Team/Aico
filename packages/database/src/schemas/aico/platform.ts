import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import { generatePublicCode, idGenerator } from '../../utils/idGenerator';
import { createdAt, timestamptz, updatedAt } from '../_helpers';
import { users } from '../user';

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
