import { createHash } from 'node:crypto';

import { and, eq, gt, sql } from 'drizzle-orm';
import { z } from 'zod';

import {
  orgAnalysisFees,
  orgClassifierJobs as jobs,
  orgUsageClassifications,
} from '@/database/schemas/aicoOrganization';
import type { LobeChatDatabase, Transaction } from '@/database/type';
import { aicoEnv } from '@/envs/aico';

import { sendSecurityAlert } from '../securityAlert';
import { overnight } from './classifierClock';
import { configuredClassifier } from './orgAiProvider';
import { classificationVersion, reportingEnabled } from './orgReportingService';
import {
  classifierInstruction,
  prepareClassificationWindows,
  validateClassification,
} from './usageClassifierService';

const name = z.string().trim().min(1).max(256);
const policy = z
  .object({
    approvalId: name,
    credentialRef: name,
    model: name,
    provider: name,
    region: name,
    funding: z.enum(['platform', 'member']),
    retention: z.literal(false),
    training: z.literal(false),
    threshold: z.number().positive().max(1),
    maxMicroUsd: z.number().int().safe().positive(),
    version: z.literal(classificationVersion),
    attemptLimit: z.number().int().min(1).max(3),
  })
  .strict();

// Server dependency only. No network adapter is registered until the exact model,
// terms, calibrated cutoff and maximum charge per bounded request are approved.
// Adapter must honor cancellation, disable telemetry, and never retry internally.
export interface ApprovedClassifier {
  policy: z.infer<typeof policy>;
  predict: (input: { instruction: string; text: string; signal: AbortSignal }) => Promise<unknown>;
}
function approved(adapter: ApprovedClassifier) {
  const parsed = policy.safeParse(adapter.policy);
  const ceiling = aicoEnv.AICO_ORG_CLASSIFIER_DAILY_MICRO_USD;
  if (
    !reportingEnabled() ||
    !aicoEnv.AICO_ORG_CLASSIFIER_ENABLED ||
    !aicoEnv.AICO_ORG_CLASSIFIER_MODEL_ENABLED ||
    !parsed.success ||
    typeof adapter.predict !== 'function' ||
    !Number.isSafeInteger(ceiling) ||
    ceiling < parsed.data.maxMicroUsd ||
    parsed.data.approvalId !== aicoEnv.AICO_ORG_CLASSIFIER_APPROVAL_ID ||
    parsed.data.credentialRef !== aicoEnv.AICO_ORG_CLASSIFIER_CREDENTIAL_REF
  )
    return null;
  return { ...parsed.data, ceiling };
}
type Approval = NonNullable<ReturnType<typeof approved>>;
type Lease = { id: string; operationId: string; leaseId: string; attempts: number };
type Prediction = NonNullable<ReturnType<typeof validateClassification>>;
type Failure = NonNullable<typeof jobs.$inferSelect.failure>;

async function enqueue(db: LobeChatDatabase) {
  await db.execute(sql`
 INSERT INTO org_classifier_jobs(operation_id,version)
 SELECT k.operation_id,${classificationVersion}
 FROM org_usage_turn_links k JOIN org_usage_events e ON e.operation_id=k.operation_id
 JOIN organizations o ON o.id=e.org_id AND o.status='active'
 WHERE ${overnight()} AND e.operation='chat' AND e.mode='enforce'
   AND e.completed_at IS NOT NULL AND e.outcome='usage' AND e.assistant_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM org_usage_classifications c WHERE c.operation_id=e.operation_id AND c.version=${classificationVersion})
   AND NOT EXISTS (SELECT 1 FROM org_classifier_jobs j WHERE j.operation_id=e.operation_id AND j.version=${classificationVersion})
 ORDER BY k.expires_at,k.operation_id LIMIT 200
 ON CONFLICT DO NOTHING`);
}

async function claim(db: LobeChatDatabase, config: Approval) {
  const { rows } = await db.execute<Lease>(sql`
 WITH due AS (
  SELECT id FROM org_classifier_jobs WHERE state IN ('pending','leased') AND version=${classificationVersion}
   AND due_at<=clock_timestamp() ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
 )
 UPDATE org_classifier_jobs j SET state='leased',attempts=least(attempts+1,${config.attemptLimit + 1}),
 lease_id=gen_random_uuid(),due_at=clock_timestamp()+interval '60 seconds'
 FROM due WHERE j.id=due.id
 RETURNING j.id,j.operation_id AS "operationId",j.lease_id AS "leaseId",j.attempts`);
  return rows[0];
}
const owns = (lease: Lease) =>
  and(
    eq(jobs.id, lease.id),
    eq(jobs.leaseId, lease.leaseId),
    eq(jobs.state, 'leased'),
    eq(jobs.version, classificationVersion),
    gt(jobs.dueAt, sql`clock_timestamp()`),
  );

async function fail(tx: Transaction, lease: Lease, config: Approval, failure: Failure) {
  const retry =
    lease.attempts < config.attemptLimit && ['provider', 'invalid', 'timeout'].includes(failure);
  await tx
    .update(jobs)
    .set({
      failure,
      state: retry ? 'pending' : 'failed',
      leaseId: null,
      dueAt: sql`clock_timestamp()+${30 * 2 ** lease.attempts} * interval '1 second'`,
    })
    .where(owns(lease));
}

// Source pointers are private, short-lived and never supplied by a cron caller.
// A fresh turn seals a single segment. Never fetch a topic or an attachment.
async function readInput(tx: Transaction, lease: Lease) {
  const { rows } = await tx.execute<{
    orgId: string;
    userId: string;
    memberId: string;
    generation: number;
    teamId: string;
    topicId: string;
    segmentId: string;
    localDay: string;
    at: string;
    budgetId: string;
    budgetEpoch: number;
    zoneVersion: number;
    messageId: string;
    revision: string;
    auto: boolean | null;
    content: string;
  }>(sql`
 SELECT e.org_id AS "orgId",h.user_id AS "userId",e.org_member_id AS "memberId",k.generation,
 e.team_id AS "teamId",k.topic_id AS "topicId",k.segment_id AS "segmentId",e.reporting_date::text AS "localDay",
 e.budget_id AS "budgetId",e.budget_epoch AS "budgetEpoch",e.reporting_time_zone_version AS "zoneVersion",
 floor(extract(epoch FROM e.authorized_at)*1000)::text AS at,k.message_id AS "messageId",
 extract(epoch FROM k.source_revision)::text AS revision,e.auto_selected AS auto,m.content
 FROM org_usage_turn_links k
 JOIN org_usage_events e ON e.operation_id=k.operation_id AND e.org_id=k.org_id AND e.org_member_id=k.org_member_id
  AND e.member_generation=k.generation AND e.mode='enforce' AND e.operation='chat' AND e.outcome='usage'
  AND e.completed_at IS NOT NULL AND e.assistant_id IS NULL AND e.assistant_version IS NULL
  AND e.work_category IS NULL AND e.team_id IS NOT NULL AND e.reporting_date IS NOT NULL
 JOIN usage_holds h ON h.id=e.hold_id AND h.org_id=e.org_id AND h.org_member_id=e.org_member_id
  AND h.member_generation=e.member_generation AND h.billing_source='organization' AND h.status='settled'
  AND h.mode='enforce' AND h.subject_type='budget' AND h.operation='chat'
  AND h.budget_id=e.budget_id AND h.budget_epoch=e.budget_epoch AND h.team_id=e.team_id
  AND h.reporting_date=e.reporting_date AND h.reporting_time_zone_version=e.reporting_time_zone_version
  AND h.assistant_id IS NULL AND h.authorized_at=e.authorized_at AND h.auto_selected=e.auto_selected
  AND h.settle_reason='usage' AND h.charged_micro_usd>0
 JOIN usage_logs l ON l.id=e.usage_log_id AND l.hold_id=h.id AND l.billing_source='organization'
  AND l.user_id=h.user_id AND l.org_id=e.org_id AND l.org_member_id=e.org_member_id AND l.member_generation=e.member_generation
  AND l.budget_id=e.budget_id AND l.budget_epoch=e.budget_epoch AND l.settlement_status='synchronized'
  AND l.team_id=e.team_id AND l.reporting_date=e.reporting_date AND l.assistant_id IS NULL
  AND l.reporting_time_zone_version=e.reporting_time_zone_version AND l.authorized_at=e.authorized_at
  AND l.auto_selected=e.auto_selected AND l.cost_micro_usd=h.charged_micro_usd
 JOIN organization_members member ON member.id=e.org_member_id AND member.org_id=e.org_id
  AND member.membership_generation=e.member_generation AND member.user_id=h.user_id AND member.status='active'
 JOIN organizations o ON o.id=e.org_id AND o.status='active'
 JOIN agent_operations a ON a.id=k.turn_id AND a.id=k.segment_id AND a.user_id=h.user_id
  AND a.model_runtime_config->'aicoBilling'->>'source'='organization'
  AND a.model_runtime_config->'aicoBilling'->>'organizationId'=e.org_id
  AND a.model_runtime_config->'aicoFreshTurn'='true'::jsonb
  AND a.trigger='chat' AND a.workspace_id IS NULL AND a.thread_id IS NULL
  AND a.parent_operation_id IS NULL AND a.task_id IS NULL AND a.chat_group_id IS NULL
 JOIN topics t ON t.id=k.topic_id AND t.id=a.topic_id AND t.user_id=h.user_id AND t.workspace_id IS NULL
  AND t.sender_id IS NULL AND t.group_id IS NULL AND t.is_deleted IS NOT TRUE
 JOIN messages m ON m.id=k.message_id AND m.id=a.app_context->>'sourceMessageId' AND m.topic_id=t.id AND m.user_id=h.user_id
  AND m.workspace_id IS NULL AND m.role='user' AND m.thread_id IS NULL AND m.group_id IS NULL
  AND m.message_group_id IS NULL AND m.is_deleted IS NOT TRUE AND m.updated_at=k.source_revision AND m.updated_at=m.created_at AND m.created_at<=a.created_at
  AND m.created_at>=member.joined_at AND m.created_at>=e.authorized_at-interval '30 minutes'
  AND octet_length(m.content) BETWEEN 1 AND 8192
 WHERE k.operation_id=${lease.operationId} AND ${overnight()}
  AND e.operation_id='hold:'||h.id AND e.authorized_at>=a.created_at AND e.authorized_at<=k.created_at + interval '1 second' AND e.authorized_at>=k.created_at-interval '30 minutes'
  AND NOT EXISTS (SELECT 1 FROM messages_files f WHERE f.message_id=m.id)
  AND NOT EXISTS (SELECT 1 FROM org_usage_classifications c WHERE c.operation_id=e.operation_id AND c.version=${classificationVersion})
 FOR SHARE`);
  const row = rows[0];
  if (!row?.content.trim()) return null;
  const { at, messageId, revision, auto, content, budgetId, budgetEpoch, zoneVersion, ...context } =
    row;
  try {
    const { windows } = prepareClassificationWindows(
      [
        {
          ...context,
          assistant: null,
          media: false,
          payer: 'organization',
          authorizedAtMs: Number(at),
          events: [
            {
              eventId: lease.operationId,
              route: auto === null ? 'unknown' : auto ? 'auto' : 'manual',
            },
          ],
          messages: [{ id: messageId, revision, currentRevision: revision }],
        },
      ],
      String(classificationVersion),
    );
    if (windows.length !== 1 || windows[0].messages.length !== 1) return null;
    // A tool loop or retry can settle several holds for one source message.
    // Keep the full lease fingerprint for stale-input checks, but count each
    // original prompt only once when establishing an independent cohort.
    const sample = createHash('sha256')
      .update(JSON.stringify([row.orgId, messageId]))
      .digest('hex');
    // In-memory identity for this five-job run only. Never publish or log a
    // content digest. Each hold still passes the full eligibility query twice.
    const reuseKey = createHash('sha256')
      .update(
        JSON.stringify([
          classificationVersion,
          context,
          messageId,
          revision,
          auto,
          budgetId,
          budgetEpoch,
          zoneVersion,
          content,
        ]),
      )
      .digest('hex');
    return {
      fee: {
        budgetId,
        epoch: budgetEpoch,
        memberId: row.memberId,
        generation: row.generation,
        teamId: row.teamId,
        day: row.localDay,
        zoneVersion,
      },
      text: content,
      key: windows[0].key,
      orgId: row.orgId,
      sample: 'turn-v2:' + sample,
      reuseKey,
    };
  } catch {
    return null;
  }
}

async function prepare(
  tx: Transaction,
  lease: Lease,
  config: Approval,
  completed: ReadonlyMap<string, Prediction>,
) {
  if (!(await tx.select({ id: jobs.id }).from(jobs).where(owns(lease)).for('update')).length)
    return;
  if (lease.attempts > config.attemptLimit) return fail(tx, lease, config, 'expired');
  const input = await readInput(tx, lease);
  if (!input) return fail(tx, lease, config, 'input');
  const prior = completed.get(input.reuseKey);
  if (prior) return { ...input, prior };
  // Never release a reservation on timeout. The external charge is uncertain.
  const { rows } = await tx.execute(sql`
 INSERT INTO org_classifier_budget_days(day,reserved_micro_usd)
 VALUES ((clock_timestamp() AT TIME ZONE 'UTC')::date,${config.maxMicroUsd})
 ON CONFLICT(day) DO UPDATE SET reserved_micro_usd=org_classifier_budget_days.reserved_micro_usd+excluded.reserved_micro_usd
 WHERE org_classifier_budget_days.reserved_micro_usd<=${config.ceiling - config.maxMicroUsd}
 RETURNING day`);
  if (!rows.length) return fail(tx, lease, config, 'budget');
  if ((await tx.select({ id: jobs.id }).from(jobs).where(owns(lease))).length)
    return { ...input, prior: null };
}

async function classify(adapter: ApprovedClassifier, text: string, config: Approval) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('timeout'));
      }, 5000);
    });
    const response = await Promise.race([
      adapter.predict({ instruction: classifierInstruction, text, signal: controller.signal }),
      timeout,
    ]);
    if (config.funding === 'member') {
      const measured = z
        .object({
          result: z.unknown(),
          micro: z.number().int().safe().min(0).max(config.maxMicroUsd),
        })
        .strict()
        .safeParse(response);
      if (!measured.success) return { failure: 'invalid' as const };
      const result = validateClassification(measured.data.result, config.threshold);
      return result ? { result, micro: measured.data.micro } : { failure: 'invalid' as const };
    }
    const result = validateClassification(response, config.threshold);
    return result ? { result } : { failure: 'invalid' as const };
  } catch {
    return { failure: controller.signal.aborted ? ('timeout' as const) : ('provider' as const) };
  } finally {
    clearTimeout(timer);
  }
}

export async function runClassifierWorker(
  db: LobeChatDatabase,
  adapter: ApprovedClassifier | undefined = configuredClassifier(),
) {
  const config = adapter && approved(adapter);
  if (!adapter || !config) return { enabled: false };
  const active = () => JSON.stringify(approved(adapter)) === JSON.stringify(config);
  await enqueue(db);
  // Never reuse across runs or deployments. Published analytics deliberately
  // contain no proof of historical source content or deployment identity.
  const completed = new Map<string, Prediction>();
  let published = 0;
  for (let i = 0; i < 5 && active(); i++) {
    const lease = await claim(db, config);
    if (!lease) break;
    const input = await db.transaction((tx) => prepare(tx, lease, config, completed));
    if (!input || !active()) continue;
    const outcome = input.prior
      ? { result: input.prior }
      : await classify(adapter, input.text, config);
    const inserted = await db.transaction(async (tx) => {
      if (!(await tx.select({ id: jobs.id }).from(jobs).where(owns(lease)).for('update')).length)
        return;
      if (!active()) return fail(tx, lease, config, 'expired');
      if ('failure' in outcome && outcome.failure) return fail(tx, lease, config, outcome.failure);
      const current = await readInput(tx, lease);
      if (
        !current ||
        current.key !== input.key ||
        current.reuseKey !== input.reuseKey ||
        current.text !== input.text
      )
        return fail(tx, lease, config, 'input');
      const done = await tx
        .update(jobs)
        .set({ state: 'done', leaseId: null, failure: null })
        .where(owns(lease))
        .returning({ id: jobs.id });
      if (!done.length) return;
      const { confidence, ...labels } = outcome.result;
      const records = await tx
        .insert(orgUsageClassifications)
        .values({
          ...labels,
          confidenceBp: Math.round(confidence * 10000),
          orgId: input.orgId,
          operationId: lease.operationId,
          source: 'model',
          windowKey: input.sample,
          version: classificationVersion,
        })
        .onConflictDoNothing()
        .returning({ id: orgUsageClassifications.id });
      if (records.length && 'micro' in outcome && outcome.micro && outcome.micro > 0) {
        await tx
          .insert(orgAnalysisFees)
          .values({
            ...current.fee,
            orgId: current.orgId,
            sample: current.sample,
            model: config.model,
            micro: outcome.micro,
          })
          .onConflictDoNothing();
      }
      return records.length;
    });
    if (inserted && outcome.result) {
      completed.set(input.reuseKey, outcome.result);
      published += inserted;
    }
  }
  const { rows } = await db.execute<{ backlog: number; alert: boolean }>(sql`
 SELECT count(*)::int AS backlog,coalesce(min(created_at)<clock_timestamp()-interval '10 minutes',false) AS alert
 FROM org_classifier_jobs WHERE version=${classificationVersion} AND state IN ('pending','leased')`);
  if (rows[0]?.alert)
    await sendSecurityAlert(db, {
      type: 'org.classifier.backlog',
      severity: 'warning',
      summary: 'Organization classifier backlog exceeds ten minutes',
      details: { backlog: rows[0].backlog, version: classificationVersion },
    });
  return { enabled: true, published, ...rows[0] };
}
