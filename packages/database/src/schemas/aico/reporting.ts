import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, timestamptz } from '../_helpers';
import { organizationMembers, organizations } from './organizations';
import { orgUsageEvents } from './usage';

const owner = () => ({
  orgId: text('org_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  orgMemberId: text('org_member_id')
    .notNull()
    .references(() => organizationMembers.id, { onDelete: 'cascade' }),
  generation: integer('generation').notNull(),
});

// The publication is also the contribution. Never duplicate amounts here, or
// join a charge to more than one published version in a report.
export const orgUsageClassifications = pgTable(
  'org_usage_classifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    operationId: text('operation_id')
      .notNull()
      .references(() => orgUsageEvents.operationId, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    category: text('category').notNull(),
    source: text('source').$type<'media' | 'assistant' | 'model'>().notNull(),
    windowKey: text('window_key'),
    complexity: text('complexity'),
    confidenceBp: integer('confidence_bp'),
    workRelevance: text('work_relevance'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('org_usage_published_once').on(t.operationId, t.version),
    index('org_usage_classified').on(t.orgId, t.version),
    check('org_usage_confidence', sql`${t.confidenceBp} BETWEEN 0 AND 10000`),
  ],
);

// A thread is a saved scope, not a chat topic. Store only allowlisted tool
// requests and revision citations. Rebuild the result with live permissions.
export const orgManagerThreads = pgTable(
  'org_manager_threads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ...owner(),
    organizationWide: boolean('organization_wide').notNull(),
    teamIds: text('team_ids').array().notNull(),
    memberId: text('member_id'),
    memberGeneration: integer('member_generation'),
    from: date('from_day').notNull(),
    to: date('to_day').notNull(),
    createdAt: createdAt(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    index('org_manager_owner').on(t.orgId, t.orgMemberId, t.generation, t.createdAt),
    index('org_manager_expiry').on(t.expiresAt),
    check(
      'org_manager_dates',
      sql`${t.from} <= ${t.to} AND (${t.memberId} IS NULL) = (${t.memberGeneration} IS NULL)`,
    ),
  ],
);

export const orgManagerAnswers = pgTable(
  'org_manager_answers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => orgManagerThreads.id, { onDelete: 'cascade' }),
    tool: text('tool').notNull(),
    revision: text('revision').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('org_manager_thread').on(t.threadId, t.createdAt)],
);

// Delivery is an atomic insert into the in-app notice inbox. The notice's
// unique event key and this cursor commit together, without an external send.
export const orgReportSchedules = pgTable(
  'org_report_schedules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ...owner(),
    cadence: text('cadence').$type<'weekly' | 'monthly' | 'off'>().notNull(),
    threshold: bigint('threshold_micro_usd', { mode: 'number' }),
    below: boolean('below').notNull().default(false),
    nextCheckAt: timestamptz('next_check_at').defaultNow().notNull(),
    lastSummaryDay: date('last_summary_day'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('org_report_subscriber').on(t.orgId, t.orgMemberId, t.generation),
    index('org_report_due').on(t.nextCheckAt),
    check('org_report_threshold', sql`${t.threshold} > 0`),
  ],
);

// Jobs carry only canonical charge IDs. Private source references remain in
// org_usage_turn_links and expire independently of operational bookkeeping.
export const orgClassifierJobs = pgTable(
  'org_classifier_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    operationId: text('operation_id')
      .notNull()
      .references(() => orgUsageEvents.operationId, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    state: text('state')
      .$type<'pending' | 'leased' | 'done' | 'failed'>()
      .default('pending')
      .notNull(),
    attempts: integer('attempts').default(0).notNull(),
    dueAt: timestamptz('due_at').defaultNow().notNull(),
    leaseId: uuid('lease_id'),
    failure: text('failure').$type<
      'input' | 'provider' | 'invalid' | 'expired' | 'budget' | 'timeout'
    >(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('org_classifier_job_once').on(t.operationId, t.version),
    index('org_classifier_due').on(t.state, t.dueAt),
    check('org_classifier_attempts', sql`${t.attempts}>=0`),
    check('org_classifier_lease', sql`(${t.state}='leased')=(${t.leaseId} IS NOT NULL)`),
  ],
);

// Platform-only safety ceiling. Reserve the worst case before every attempt,
// including retries, and keep uncertain charges reserved for this UTC day.
export const orgClassifierBudgetDays = pgTable(
  'org_classifier_budget_days',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    day: date('day').notNull(),
    reserved: bigint('reserved_micro_usd', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('org_classifier_budget_day').on(t.day),
    check('org_classifier_budget_positive', sql`${t.reserved}>=0`),
  ],
);

// One measured inference per organization and sealed prompt, even if a tool
// loop produced several holds. No message IDs, labels or content in billing.
export const orgAnalysisFees = pgTable(
  'org_analysis_fees',
  {
    sample: text('sample').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    memberId: text('member_id')
      .notNull()
      .references(() => organizationMembers.id, { onDelete: 'cascade' }),
    generation: integer('generation').notNull(),
    teamId: text('team_id').notNull(),
    budgetId: text('budget_id').notNull(),
    epoch: integer('epoch').notNull(),
    zoneVersion: integer('zone_version').notNull(),
    day: date('day').notNull(),
    model: text('model').notNull(),
    micro: bigint('micro', { mode: 'number' }).notNull(),
    logId: text('log_id'),
    createdAt: createdAt(),
  },
  (t) => [
    index('org_analysis_grant').on(t.orgId, t.memberId, t.budgetId, t.epoch, t.day),
    check('org_analysis_positive', sql`${t.micro} > 0`),
  ],
);
