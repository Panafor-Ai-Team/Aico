import { bigint, index, integer, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

import { createNanoId, idGenerator } from '../../utils/idGenerator';
import { createdAt, timestamptz, updatedAt } from '../_helpers';
import { users } from '../user';
import { platformAdminUsers } from './admins';
import { organizationMembers, organizations } from './organizations';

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
