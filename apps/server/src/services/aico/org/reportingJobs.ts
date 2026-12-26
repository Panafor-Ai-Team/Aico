import { and, eq, inArray, lt, lte, sql } from 'drizzle-orm';

import { expireRequests } from '@/database/models/organization/requests';
import {
  organizationMembers,
  organizations,
  orgManagerThreads,
  orgNotices,
  orgReportSchedules,
  orgUsageClassifications,
  orgUsageTurnLinks,
} from '@/database/schemas/aicoOrganization';
import type { LobeChatDatabase, Transaction } from '@/database/type';
import { aicoEnv } from '@/envs/aico';

import { getLedgerConfig } from '../ledger/config';
import { collectAnalysisFees } from './analysisFees';
import { configuredClassifier } from './orgAiProvider';
import {
  authorizeReport,
  classificationVersion,
  denyReport,
  reportingEnabled,
} from './orgReportingService';
import { classificationCategory } from './usageClassifierService';
import { type ApprovedClassifier, runClassifierWorker } from './usageClassifierWorker';
import { reconcileVideoOutcomes } from './videoOutcomes';

// No model credential and no access to turns or message text. Hold row locks
// for the duration of this bounded local write, never across network calls.
export async function classifyShortcuts(tx: Transaction) {
  if (!reportingEnabled() || !aicoEnv.AICO_ORG_CLASSIFIER_ENABLED) return 0;
  const work = await tx.execute<{
    orgId: string;
    operationId: string;
    category: string;
    media: boolean;
  }>(sql`
  SELECT e.org_id AS "orgId",e.operation_id AS "operationId",e.work_category AS category,
    e.operation IN ('image','video','tts','transcribe') AS media
  FROM org_usage_events e
  JOIN organizations o ON o.id=e.org_id AND o.status='active'
  JOIN usage_logs l ON l.id=e.usage_log_id AND l.hold_id=e.hold_id AND l.billing_source='organization'
    AND l.org_id=e.org_id AND l.org_member_id=e.org_member_id AND l.member_generation=e.member_generation
    AND l.budget_id=e.budget_id AND l.budget_epoch=e.budget_epoch AND l.settlement_status='synchronized'
  WHERE e.mode='enforce' AND e.completed_at IS NOT NULL AND e.reporting_date IS NOT NULL
    AND (e.operation IN ('image','video','tts','transcribe') OR
      (e.assistant_id IS NOT NULL AND e.assistant_version IS NOT NULL
       AND e.work_category IN (${sql.join(
         classificationCategory.options.map((c) => sql`${c}`),
         sql`,`,
       )})))
    AND NOT EXISTS (SELECT 1 FROM org_usage_classifications c WHERE c.operation_id=e.operation_id AND c.version=${classificationVersion})
  ORDER BY e.completed_at,e.operation_id LIMIT 500 FOR UPDATE OF e SKIP LOCKED
 `);
  if (!work.rows.length) return 0;
  const records = work.rows.map(({ media, orgId, operationId, category }) => ({
    orgId,
    operationId,
    version: classificationVersion,
    category: media ? 'media' : category,
    source: media ? ('media' as const) : ('assistant' as const),
  }));
  const inserted = await tx
    .insert(orgUsageClassifications)
    .values(records)
    .onConflictDoNothing()
    .returning({ id: orgUsageClassifications.id });
  return inserted.length;
}

interface Preferences {
  cadence: 'weekly' | 'monthly' | 'off';
  threshold: number | null;
}

export async function reportPreferences(
  tx: Transaction,
  userId: string,
  orgId: string,
  input?: Preferences,
) {
  const { actor } = await authorizeReport(tx, userId, { orgId });
  if (!actor.manager) denyReport();
  const s = orgReportSchedules;
  const owner = { orgId, orgMemberId: actor.id, generation: actor.generation };
  const [old] = await tx
    .select()
    .from(s)
    .where(
      and(eq(s.orgId, orgId), eq(s.orgMemberId, actor.id), eq(s.generation, actor.generation)),
    );
  if (!input) return { cadence: old?.cadence ?? 'off', threshold: old?.threshold ?? null };
  await tx
    .insert(s)
    .values({ ...owner, ...input })
    .onConflictDoUpdate({
      target: [s.orgId, s.orgMemberId, s.generation],
      set: {
        ...input,
        nextCheckAt: new Date(),
        below: sql`CASE WHEN ${s.threshold} IS NOT DISTINCT FROM ${input.threshold} THEN ${s.below} ELSE false END`,
      },
    });
  return input;
}

// ISO weeks close on Sunday. A delayed worker sends the most recent closed
// period only. Never attach financial data to a notice that can outlive a role.
export function summaryDay(cadence: Preferences['cadence'], today: string) {
  if (cadence === 'off') return null;
  const end = new Date(today + 'T00:00:00Z');
  if (cadence === 'monthly') end.setUTCDate(0);
  else end.setUTCDate(end.getUTCDate() - (end.getUTCDay() || 7));
  return end.toISOString().slice(0, 10);
}

async function deliverReports(tx: Transaction, now: Date) {
  const s = orgReportSchedules;
  const due = await tx
    .select()
    .from(s)
    .where(lte(s.nextCheckAt, now))
    .orderBy(s.nextCheckAt)
    .limit(50)
    .for('update', { skipLocked: true });
  let delivered = 0;
  for (const sub of due) {
    const { orgId, orgMemberId, generation, cadence } = sub;
    const [recipient] = await tx
      .select({
        balance: organizations.walletBalanceMicroUsd,
        alerts: organizations.alertSettings,
        zone: organizations.reportingTimeZone,
      })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizations.id, organizationMembers.orgId))
      .where(
        and(
          eq(organizations.id, orgId),
          eq(organizations.status, 'active'),
          eq(organizationMembers.id, orgMemberId),
          eq(organizationMembers.status, 'active'),
          eq(organizationMembers.membershipGeneration, generation),
          inArray(organizationMembers.role, ['owner', 'admin']),
          sql`(${organizationMembers.role}<>'owner' OR ${organizationMembers.userId}=${organizations.ownerUserId})`,
        ),
      )
      .for('share');
    if (!recipient || (cadence === 'off' && sub.threshold === null)) {
      await tx.delete(s).where(eq(s.id, sub.id));
      continue;
    }
    const notices: { kind: string; eventId: string }[] = [];
    const below =
      recipient.alerts?.balance === true &&
      sub.threshold !== null &&
      recipient.balance < sub.threshold;
    if (below && !sub.below) notices.push({ kind: 'reportBalance', eventId: crypto.randomUUID() });
    let lastSummaryDay = sub.lastSummaryDay;
    if (recipient.zone && cadence !== 'off' && recipient.alerts?.[cadence] === true) {
      try {
        const local = new Intl.DateTimeFormat('sv-SE', { timeZone: recipient.zone });
        const day = summaryDay(cadence, local.format(now));
        if (
          day &&
          day >= local.format(sub.createdAt) &&
          (!lastSummaryDay || day > lastSummaryDay)
        ) {
          notices.push({
            kind: cadence === 'weekly' ? 'reportWeekly' : 'reportMonthly',
            eventId: 'report:' + cadence + ':' + day,
          });
          lastSummaryDay = day;
        }
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    }
    if (notices.length) {
      const inserted = await tx
        .insert(orgNotices)
        .values(notices.map((n) => ({ ...n, orgId, orgMemberId, generation })))
        .onConflictDoNothing()
        .returning({ id: orgNotices.id });
      delivered += inserted.length;
    }
    await tx
      .update(s)
      .set({ below, lastSummaryDay, nextCheckAt: new Date(now.getTime() + 15 * 60_000) })
      .where(eq(s.id, sub.id));
  }
  return delivered;
}

export async function runReportingJobs(db: LobeChatDatabase, adapter?: ApprovedClassifier) {
  const now = new Date();
  // Continue retention cleanup during rollback of the feature flags.
  const expired = await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: orgManagerThreads.id })
      .from(orgManagerThreads)
      .where(lt(orgManagerThreads.expiresAt, now))
      .limit(500)
      .for('update', { skipLocked: true });
    if (rows.length)
      await tx.delete(orgManagerThreads).where(
        inArray(
          orgManagerThreads.id,
          rows.map((row) => row.id),
        ),
      );
    const links = await tx
      .select({ id: orgUsageTurnLinks.operationId })
      .from(orgUsageTurnLinks)
      .where(lt(orgUsageTurnLinks.expiresAt, now))
      .limit(500)
      .for('update', { skipLocked: true });
    if (links.length)
      await tx.delete(orgUsageTurnLinks).where(
        inArray(
          orgUsageTurnLinks.operationId,
          links.map((row) => row.id),
        ),
      );
    return rows.length + links.length;
  });
  if (aicoEnv.AICO_ORG_WORKSPACE) await expireRequests(db);
  if (aicoEnv.AICO_ORG_USAGE_ATTRIBUTION) await reconcileVideoOutcomes(db);
  if (!reportingEnabled()) return { expired, classified: 0, delivered: 0 };
  const delivered = await db.transaction((tx) => deliverReports(tx, now));
  const classified = await db.transaction(classifyShortcuts);
  const deployment = adapter ?? configuredClassifier();
  const classifier = await runClassifierWorker(db, deployment);
  if (
    classifier.enabled &&
    deployment?.policy.funding === 'member' &&
    getLedgerConfig().mode === 'enforce'
  ) {
    await db.transaction(collectAnalysisFees);
  }
  return { expired, classified, delivered, classifier };
}
