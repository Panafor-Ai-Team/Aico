import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, timestamptz } from '../_helpers';

const money = (name: string) => bigint(name, { mode: 'number' });
const identity = () => ({
  orgId: text('org_id').notNull(),
  orgMemberId: text('org_member_id').notNull(),
  generation: integer('generation').notNull(),
});

// Validate organization, team, membership and generation together in the writer.
// No restrictive references to teams while old binaries can still delete them.
export const organizationTeamAdmins = pgTable(
  'organization_team_admins',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ...identity(),
    teamId: text('team_id').notNull(),
    appointedBy: text('appointed_by').notNull(),
    revokedAt: timestamptz('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('org_team_admin_live')
      .on(t.orgId, t.orgMemberId, t.generation, t.teamId)
      .where(sql`${t.revokedAt} IS NULL`),
    index('org_managers_by_team').on(t.orgId, t.teamId),
  ],
);

export const orgBudgetRequests = pgTable(
  'org_budget_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ...identity(),
    teamId: text('team_id').notNull(),
    budgetId: text('budget_id'),
    epoch: integer('epoch'),
    kind: text('kind').notNull(),
    rate: integer('rate'),
    base: money('base_micro_usd'),
    requested: money('requested_micro_usd'),
    approved: money('approved_micro_usd'),
    parentId: uuid('parent_id'),
    status: text('status').default('pending').notNull(),
    decisionReason: text('decision_reason'),
    decisionFingerprint: text('decision_fingerprint'),
    reviewerId: text('reviewer_id'),
    reason: text('reason'),
    expiresAt: timestamptz('expires_at').notNull(),
    decidedAt: timestamptz('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('org_request_one_open')
      .on(t.orgId, t.orgMemberId, t.generation)
      .where(sql`${t.status} IN ('pending','escalated') AND ${t.parentId} IS NULL`),
    uniqueIndex('org_request_one_escalation')
      .on(t.parentId)
      .where(sql`${t.status}='pending' AND ${t.parentId} IS NOT NULL`),
    check(
      'org_request_status',
      sql`${t.status} IN ('pending','escalated','approved','expired','cancelled','rejected')`,
    ),
    check(
      'org_request_scope',
      sql`${t.generation}>0 AND ((${t.kind}='initial' AND ${t.budgetId} IS NULL AND ${t.epoch} IS NULL AND ${t.rate} IS NULL)
     OR (${t.kind}='increase' AND ${t.budgetId} IS NOT NULL AND ${t.epoch} IS NOT NULL AND ${t.rate} IS NOT NULL AND ${t.requested} IS NOT NULL))`,
    ),
    index('org_request_due').on(t.orgId, t.status, t.expiresAt),
    check(
      'org_request_amounts',
      sql`${t.requested}>0 AND ${t.approved}>0 AND ${t.base}>=0 AND ${t.rate} IN (25,50,100)`,
    ),
  ],
);

export const memberBudgetCycles = pgTable(
  'member_budget_cycles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ...identity(),
    budgetId: text('budget_id').notNull(),
    epoch: integer('epoch').notNull(),
    period: text('period').notNull(),
    startsAt: timestamptz('starts_at'),
    endsAt: timestamptz('ends_at'),
    base: money('base_micro_usd'),
    temporary: money('temporary_micro_usd'),
    funded: money('funded_micro_usd').notNull(),
    spent: money('spent_micro_usd').notNull(),
    held: money('held_micro_usd').notNull(),
    refund: money('refund_micro_usd').notNull(),
    prepaid: money('prepaid_micro_usd').notNull(),
    closeReason: text('close_reason').notNull(),
    requestCount: integer('request_count').notNull(),
    revision: integer('revision').notNull(),
    closedAt: timestamptz('closed_at').defaultNow().notNull(),
  },
  (t) => [
    check(
      'org_cycle_nonnegative',
      sql`${t.epoch}>=0 AND ${t.generation}>0 AND ${t.requestCount}>=0 AND ${t.funded}>=0 AND ${t.spent}>=0 AND ${t.held}>=0 AND ${t.refund}>=0 AND ${t.prepaid}>=0`,
    ),
    uniqueIndex('member_cycle_epoch').on(t.budgetId, t.epoch),
    index('member_cycle_history').on(t.orgId, t.orgMemberId, t.generation, t.epoch),
  ],
);

export const orgGrantEvents = pgTable(
  'org_grant_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ...identity(),
    teamId: text('team_id'),
    budgetId: text('budget_id').notNull(),
    epoch: integer('epoch').notNull(),
    sourceId: text('source_id').notNull(),
    kind: text('kind').notNull(),
    amount: money('amount_micro_usd').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('org_grant_event_once').on(t.orgId, t.kind, t.sourceId),
    index('org_grant_by_epoch').on(t.orgId, t.budgetId, t.epoch),
  ],
);

export const orgAuditLogs = pgTable(
  'org_audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orgId: text('org_id').notNull(),
    actorId: text('actor_id').notNull(),
    action: text('action').notNull(),
    targetId: text('target_id').notNull(),
    teamId: text('team_id'),
    createdAt: createdAt(),
  },
  (t) => [index('org_audit_history').on(t.orgId, t.createdAt)],
);

export const orgNotices = pgTable(
  'org_notices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ...identity(),
    eventId: text('event_id').notNull(),
    kind: text('kind').notNull(),
    createdAt: createdAt(),
    readAt: timestamptz('read_at'),
  },
  (t) => [
    uniqueIndex('org_notice_once').on(t.orgId, t.orgMemberId, t.generation, t.eventId, t.kind),
  ],
);

export const orgTeamLimits = pgTable(
  'org_team_limits',
  {
    teamId: text('team_id').primaryKey(),
    orgId: text('org_id').notNull(),
    cap: money('cap_micro_usd'),
    seats: integer('seats'),
    delegate: boolean('delegate').default(false).notNull(),
    revision: integer('revision').default(1).notNull(),
    defaultPeriod: text('default_period'),
    defaultAmount: money('default_micro_usd'),
    teamType: text('team_type'),
  },
  (t) => [
    index('org_team_limits_scope').on(t.orgId),
    check(
      'org_team_positive_limits',
      sql`${t.cap}>=0 AND ${t.seats}>0 AND ${t.defaultAmount}>0 AND (${t.defaultAmount} IS NULL)=(${t.defaultPeriod} IS NULL)`,
    ),
  ],
);

export const orgEditPreviews = pgTable(
  'org_edit_previews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ...identity(),
    digest: text('digest').notNull(),
    operation: text('operation').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    appliedAt: timestamptz('applied_at'),
    walletDelta: money('wallet_delta_micro_usd'),
    selfReason: text('self_reason'),
    createdAt: createdAt(),
  },
  (t) => [index('org_preview_expiry').on(t.expiresAt)],
);

// This private link is never returned by reporting, search or export endpoints.
export const orgUsageTurnLinks = pgTable(
  'org_usage_turn_links',
  {
    operationId: text('operation_id').primaryKey(),
    ...identity(),
    topicId: text('topic_id').notNull(),
    turnId: text('turn_id').notNull(),
    messageId: text('message_id').notNull(),
    sourceRevision: timestamptz('source_revision').notNull(),
    segmentId: text('segment_id').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('org_link_expiry').on(t.expiresAt)],
);
