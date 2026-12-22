import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  varchar,
} from 'drizzle-orm/pg-core';

import { idGenerator } from '../../utils/idGenerator';
import { createdAt, timestamptz, updatedAt } from '../_helpers';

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
