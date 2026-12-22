import { TRPCError } from '@trpc/server';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';

import {
  orgManagerAnswers as answers,
  orgManagerLimits as counters,
  orgManagerThreads as threads,
} from '@/database/schemas/aicoOrganization';
import type { LobeChatDatabase, Transaction } from '@/database/type';
import { aicoEnv } from '@/envs/aico';

import {
  managerNarrative,
  type ManagerPlatformAdapter,
  managerReservation,
  managerTool,
} from './managerQuestions';
import { configuredManager } from './orgAiProvider';
import { readRecommendations } from './orgRecommendations';
import {
  authorizeReport,
  denyReport,
  readOrgReport,
  type ReportAccess,
  type ReportInput,
} from './orgReportingService';

export { managerTool } from './managerQuestions';

function visibleThread(access: ReportAccess) {
  if (!aicoEnv.AICO_ORG_AI_MANAGER_ENABLED) denyReport();
  const { orgId, actor, teamIds, memberId, memberGeneration, organizationWide } = access;
  return and(
    eq(threads.orgId, orgId),
    eq(threads.orgMemberId, actor.id),
    eq(threads.generation, actor.generation),
    eq(threads.organizationWide, organizationWide),
    eq(threads.teamIds, teamIds),
    // Reappointing a lead cannot restore threads from an earlier grant.
    actor.manager
      ? undefined
      : sql`NOT EXISTS (
      SELECT 1 FROM unnest(${threads.teamIds}) AS allowed(team_id)
      WHERE NOT EXISTS (
        SELECT 1 FROM organization_team_admins a
        WHERE a.org_id=${orgId} AND a.org_member_id=${actor.id} AND a.generation=${actor.generation}
         AND a.team_id=allowed.team_id AND a.revoked_at IS NULL AND a.created_at<=${threads.createdAt}
      )
    )`,
    memberId ? eq(threads.memberId, memberId) : isNull(threads.memberId),
    memberGeneration !== null
      ? eq(threads.memberGeneration, memberGeneration)
      : isNull(threads.memberGeneration),
    gt(threads.expiresAt, new Date()),
  );
}

export async function requireManagerAnswer(
  tx: Transaction,
  access: ReportAccess,
  answerId: string,
  dates?: ReportInput,
) {
  const [row] = await tx
    .select({ id: answers.id })
    .from(threads)
    .innerJoin(answers, eq(answers.threadId, threads.id))
    .where(
      and(
        visibleThread(access),
        eq(answers.id, answerId),
        dates
          ? and(eq(threads.from, dates.from), eq(threads.to, dates.to))
          : eq(answers.tool, 'recommendations'),
      ),
    );
  if (!row) denyReport();
}

export async function readManagerHistory(tx: Transaction, access: ReportAccess) {
  const rows = await tx
    .select({
      id: answers.id,
      threadId: threads.id,
      from: threads.from,
      to: threads.to,
      tool: answers.tool,
      revision: answers.revision,
      createdAt: answers.createdAt,
    })
    .from(threads)
    .innerJoin(answers, eq(answers.threadId, threads.id))
    .where(visibleThread(access))
    .orderBy(desc(answers.createdAt))
    .limit(30);
  return rows.map((r) => ({ ...r, tool: managerTool.parse(r.tool) }));
}

export async function deleteManagerThread(tx: Transaction, access: ReportAccess, threadId: string) {
  const result = await tx
    .delete(threads)
    .where(and(visibleThread(access), eq(threads.id, threadId)))
    .returning({ id: threads.id });
  if (!result.length) denyReport();
  return { deleted: true };
}

// Serialize actor and organization usage independently of history. Deleting a
// thread cannot reset either limit. No member wallet or usage event is involved.
async function limitTools(tx: Transaction, access: ReportAccess) {
  const { orgId, actor } = access;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('org-manager'),hashtext(${orgId}))`);
  const now = Date.now();
  const minute = Math.floor(now / 60000);
  const day = Math.floor(now / 86400000);
  for (const [actorId, ceiling] of [
    ['', 120],
    [actor.id, 20],
  ] as const) {
    const [row] = await tx
      .select()
      .from(counters)
      .where(and(eq(counters.orgId, orgId), eq(counters.actorId, actorId)));
    const calls = row?.minute === minute ? row.calls + 1 : 1;
    if (calls > ceiling) throw new TRPCError({ code: 'TOO_MANY_REQUESTS' });
    const next = {
      minute,
      calls,
      day,
      tokens: row?.day === day ? row.tokens : 0,
      cost: row?.day === day ? row.cost : 0,
    };
    await tx
      .insert(counters)
      .values({ orgId, actorId, ...next })
      .onConflictDoUpdate({ target: [counters.orgId, counters.actorId], set: next });
  }
}

export async function askManager(
  tx: Transaction,
  userId: string,
  input: ReportInput,
  tool: z.infer<typeof managerTool>,
  existing?: string,
) {
  if (!aicoEnv.AICO_ORG_AI_MANAGER_ENABLED) denyReport();
  if (!managerTool.safeParse(tool).success)
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'INVALID_MANAGER_TOOL' });
  const access = await authorizeReport(tx, userId, input);
  await limitTools(tx, access);
  const { from, to } = input;
  if (existing) {
    const [row] = await tx
      .select({ id: threads.id })
      .from(threads)
      .where(
        and(
          visibleThread(access),
          eq(threads.id, existing),
          eq(threads.from, from),
          eq(threads.to, to),
        ),
      )
      .for('update');
    if (!row) denyReport();
  }
  const { report } = await readOrgReport(tx, userId, input);
  const recommendations = tool === 'recommendations' ? await readRecommendations(tx, access) : null;
  const current = await authorizeReport(tx, userId, input);
  if (JSON.stringify(access) !== JSON.stringify(current)) denyReport();
  const { orgId, actor, teamIds, organizationWide, memberId, memberGeneration } = access;
  const threadId =
    existing ??
    (
      await tx
        .insert(threads)
        .values({
          orgId,
          orgMemberId: actor.id,
          generation: actor.generation,
          organizationWide,
          teamIds,
          memberId,
          memberGeneration,
          from,
          to,
          expiresAt: new Date(Date.now() + 30 * 86400000),
        })
        .returning({ id: threads.id })
    )[0].id;
  const [answer] = await tx
    .insert(answers)
    .values({ threadId, tool, revision: report.revision })
    .returning({ id: answers.id });
  const finalAccess = await authorizeReport(tx, userId, input);
  if (JSON.stringify(access) !== JSON.stringify(finalAccess)) denyReport();
  await requireManagerAnswer(tx, finalAccess, answer.id, input);
  return { answerId: answer.id, report, recommendations, threadId, tool };
}

type Selection = Awaited<ReturnType<typeof askManager>>;

// Keep the full reservation on timeout or rejected output: the platform may
// already have been billed. A later history deletion cannot refund this cost.
async function reservePlatformCall(
  tx: Transaction,
  orgId: string,
  adapter: ManagerPlatformAdapter,
) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('org-manager'),hashtext(${orgId}))`);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('manager-platform-budget'),0)`);
  const day = Math.floor(Date.now() / 86400000);
  const [totals] = await tx
    .select({
      tokens: sql<string>`coalesce(sum(${counters.tokens}),0)`,
      microUsd: sql<string>`coalesce(sum(${counters.cost}),0)`,
    })
    .from(counters)
    .where(and(eq(counters.day, day), eq(counters.actorId, '')));
  const reservation = managerReservation(
    adapter,
    {
      maxTokens: aicoEnv.AICO_ORG_AI_MANAGER_MAX_TOKENS,
      dailyMicroUsd: aicoEnv.AICO_ORG_AI_MANAGER_DAILY_MICRO_USD,
      dailyTokens: aicoEnv.AICO_ORG_AI_MANAGER_DAILY_TOKENS,
    },
    { tokens: Number(totals.tokens), microUsd: Number(totals.microUsd) },
  );
  if (!reservation) return;
  const [held] = await tx
    .update(counters)
    .set({
      tokens: sql`${counters.tokens}+${reservation.tokens}`,
      cost: sql`${counters.cost}+${reservation.microUsd}`,
    })
    .where(and(eq(counters.orgId, orgId), eq(counters.actorId, ''), eq(counters.day, day)))
    .returning({ id: counters.orgId });
  return held ? reservation : undefined;
}

async function recheckSelection(
  tx: Transaction,
  userId: string,
  input: ReportInput,
  result: Selection,
) {
  const { access, report } = await readOrgReport(tx, userId, input);
  // Closed cycles can change independently of the selected reporting window.
  const recommendations =
    result.tool === 'recommendations' ? await readRecommendations(tx, access) : null;
  await requireManagerAnswer(tx, access, result.answerId, input);
  if (
    report.revision !== result.report.revision ||
    report.canExport !== result.report.canExport ||
    JSON.stringify(recommendations) !== JSON.stringify(result.recommendations)
  )
    throw new TRPCError({ code: 'CONFLICT', message: 'REPORT_CHANGED' });
}

export async function answerManager(
  db: LobeChatDatabase,
  userId: string,
  input: ReportInput,
  tool: z.infer<typeof managerTool>,
  existing?: string,
  adapter: ManagerPlatformAdapter = configuredManager(),
) {
  const result = await db.transaction((tx) => askManager(tx, userId, input, tool, existing));
  if (!adapter.approved || adapter.billing !== 'platform') return { ...result, narrative: null };
  const held = await db.transaction(async (tx) => {
    await recheckSelection(tx, userId, input, result);
    return reservePlatformCall(tx, input.orgId, adapter);
  });
  // The adapter is intentionally outside database locks. It cannot read a
  // prompt, conversation, previous answer, or even a raw report value.
  const narrative = await managerNarrative(adapter, held, tool, result.report.revision);
  await db.transaction((tx) => recheckSelection(tx, userId, input, result));
  return { ...result, narrative };
}
