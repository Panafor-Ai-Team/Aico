import { TRPCError } from '@trpc/server';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';

import { OrganizationModel } from '@/database/models/organization';
import { assistantLibrary } from '@/database/models/organization/assistantLibrary';
import { readWorkspace } from '@/database/models/organization/workspace';
import {
  orgManagerAnswers as answers,
  orgManagerLimits as counters,
  orgManagerThreads as threads,
} from '@/database/schemas/aicoOrganization';
import type { LobeChatDatabase, Transaction } from '@/database/type';
import { aicoEnv } from '@/envs/aico';

import {
  actionCatalog,
  type chatInput,
  managedChat,
  type ManagerAction,
  managerModels,
  ManagerUnavailable,
  parseReply,
} from './managerChat';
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

async function prepareManager(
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
  return { access, report, recommendations, tool };
}

async function saveManager(
  tx: Transaction,
  userId: string,
  input: ReportInput,
  selection: Awaited<ReturnType<typeof prepareManager>>,
  existing?: string,
) {
  const { access, report, recommendations, tool } = selection;
  const { from, to } = input;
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

export async function askManager(
  tx: Transaction,
  userId: string,
  input: ReportInput,
  tool: z.infer<typeof managerTool>,
  existing?: string,
) {
  return saveManager(
    tx,
    userId,
    input,
    await prepareManager(tx, userId, input, tool, existing),
    existing,
  );
}

async function contextForChat(
  tx: Transaction,
  userId: string,
  input: ReportInput,
  access: ReportAccess,
) {
  if (access.memberId) return null;
  const { orgId, teamId } = input;
  const workspace = await readWorkspace(tx, orgId, userId);
  const inScope = (id: string | null) =>
    access.organizationWide || (!!id && access.teamIds.includes(id));
  const scopedMembers = workspace.members.filter((m) => inScope(m.teamId));
  const grants = new Map(scopedMembers.map((m) => [m.id, m.grant]));
  const members = scopedMembers.map(
    ({ id, name, teamId, role, generation, teamAdmin, amount, period, next }) => ({
      id,
      name,
      teamId,
      role,
      generation,
      teamAdmin,
      amount,
      period,
      next,
    }),
  );
  const library = await assistantLibrary(tx, userId, orgId, teamId);
  const model = new OrganizationModel(tx);
  const teams = await Promise.all(
    workspace.teams
      .filter((t) => inScope(t.id))
      .map(async (t) => ({
        ...t,
        modelIds: access.actor.manager ? await model.getTeamModelIds(t) : undefined,
      })),
  );
  const invites = access.organizationWide
    ? (await model.listPendingInvites(orgId)).map(({ id, targetTeamId, role, expiresAt }) => ({
        id,
        targetTeamId,
        role,
        expiresAt,
      }))
    : undefined;
  const transactions = access.organizationWide
    ? (
        await model.getTransactionHistory({ orgId, from: input.from, to: input.to, limit: 100 })
      ).map(({ createdAt, type, amountMicroUsd }) => ({
        day: createdAt.toISOString().slice(0, 10),
        type,
        amountMicroUsd,
      }))
    : undefined;
  return {
    grants,
    workspace: {
      recentWalletEntries: transactions,
      actorId: access.actor.id,
      role: access.actor.role,
      teams,
      members,
      invites,
      wallet: access.organizationWide ? workspace.wallet : undefined,
      alerts: access.organizationWide ? workspace.alerts : undefined,
      audit: access.organizationWide ? workspace.audit : undefined,
      requests: workspace.requests
        .filter((r) => inScope(r.teamId))
        .map(({ reason: _, decisionReason: __, ...r }) => r),
      assistants: library?.assistants
        .filter(
          (a) => !teamId || a.grants.some((g) => g.scope === 'organization' || g.teamId === teamId),
        )
        .map(({ id, name, version, status, category, grants, settings, hasSource }) => ({
          id,
          name,
          version,
          status,
          category,
          grants,
          editable: !!settings,
          canReviewSource: !!settings && hasSource,
        })),
    },
  };
}

export async function chatWithManager(
  db: LobeChatDatabase,
  userId: string,
  input: ReportInput,
  tool: z.infer<typeof managerTool>,
  chat: z.infer<typeof chatInput>,
  procedures: Parameters<typeof actionCatalog>[1],
  existing?: string,
): Promise<{ answerId: string; threadId: string; reply: string; action: ManagerAction | null }> {
  if (!aicoEnv.AICO_ORG_AI_MANAGER_CHAT_ENABLED) denyReport();
  // Each provider gets a fresh authorized snapshot and its own managed allocation check.
  let previous: ReportAccess | undefined;
  const attempt = async (model: (typeof managerModels)[number]) => {
    const { selection, context } = await db.transaction(async (tx) => {
      const selection = await prepareManager(tx, userId, input, tool, existing);
      if (previous && JSON.stringify(previous) !== JSON.stringify(selection.access)) denyReport();
      const context = await contextForChat(tx, userId, input, selection.access);
      if (
        JSON.stringify(selection.access) !==
        JSON.stringify(await authorizeReport(tx, userId, input))
      )
        denyReport();
      return { selection, context };
    });
    const { access, report, recommendations } = selection;
    const catalog = actionCatalog(access, procedures);
    previous = access;
    const text = await managedChat(
      db,
      userId,
      input.orgId,
      chat,
      { report, recommendations, workspace: context?.workspace },
      catalog.schemas,
      model,
    );
    return { selection, context, catalog, text };
  };
  const { selection, context, catalog, text } = await attempt(managerModels[0]).catch((error) => {
    if (!(error instanceof ManagerUnavailable)) throw error;
    return attempt(managerModels[1]);
  });
  const { access } = selection;
  const answer = parseReply(text, catalog);
  if (answer.action) checkTargets(answer.action, context, access);
  const { answerId, threadId } = await db.transaction(async (tx) => {
    if (JSON.stringify(access) !== JSON.stringify(await authorizeReport(tx, userId, input)))
      denyReport();
    if (existing) {
      const [row] = await tx
        .select({ id: threads.id })
        .from(threads)
        .where(and(visibleThread(access), eq(threads.id, existing)))
        .for('update');
      if (!row) denyReport();
    }
    return saveManager(tx, userId, input, selection, existing);
  });
  return { answerId, threadId, ...answer };
}

function checkTargets(
  { name, input }: ManagerAction,
  snapshot: Awaited<ReturnType<typeof contextForChat>>,
  access: ReportAccess,
) {
  if (!snapshot) denyReport();
  const context = snapshot.workspace;
  const target = input.target as Record<string, unknown> | undefined;
  for (const id of [input.teamId, input.targetTeamId, input.destinationTeamId, target?.teamId]) {
    if (id !== undefined && !context.teams.some((t) => t.id === id)) denyReport();
  }
  for (const id of [
    input.memberId,
    input.orgMemberId,
    input.editorId,
    target?.memberId,
    ...(Array.isArray(input.memberIds) ? input.memberIds : []),
  ]) {
    if (id !== undefined && !context.members.some((m) => m.id === id)) denyReport();
  }
  if (input.requestId && !context.requests.some((r) => r.id === input.requestId)) denyReport();
  if (input.inviteId && !context.invites?.some((r) => r.id === input.inviteId)) denyReport();
  if (
    name === 'inviteMember' &&
    ((!access.organizationWide && !input.targetTeamId) ||
      (!access.actor.manager && input.role !== 'member'))
  )
    denyReport();
  if (name === 'applyWorkspaceEdit' && !access.actor.manager && input.teamId) denyReport();
  if (name === 'revokeMemberBudget') {
    const grant = snapshot.grants.get(String(input.orgMemberId));
    if (!grant) denyReport();
    input.grant = grant;
  }
  if (
    name === 'inviteMember' &&
    Array.isArray(input.assistantIds) &&
    input.assistantIds.some((id) => !context.assistants?.some((a) => a.id === id))
  )
    denyReport();
  if (
    name === 'removeWorkspaceMember' &&
    !access.actor.manager &&
    !context.members.some((m) => m.id === input.memberId && m.role === 'member' && !m.teamAdmin)
  )
    denyReport();
  if (name === 'changeOrgAssistant' || name === 'reviewOrgAssistantSource') {
    const assistant = context.assistants?.find((a) => a.id === input.id);
    if (input.id && !assistant) denyReport();
    if (name === 'reviewOrgAssistantSource' && !assistant?.canReviewSource) denyReport();
    if (
      input.grantId &&
      !assistant?.grants.some(
        (g) =>
          g.id === input.grantId &&
          g.canRevoke &&
          (access.organizationWide || g.scope !== 'organization'),
      )
    )
      denyReport();
    // In a selected team, mutations to shared definitions would also affect other teams.
    if (
      !access.organizationWide &&
      (access.actor.manager || access.teamIds.length !== access.actor.managedTeamIds.length) &&
      ['edit', 'disable', 'transfer', 'revokeSource'].includes(String(input.kind))
    )
      denyReport();
    if (['edit', 'duplicate'].includes(String(input.kind)) && !assistant?.editable) denyReport();
    if (!access.organizationWide && target?.scope === 'organization') denyReport();
    if (input.kind === 'transfer' && access.actor.role !== 'owner') denyReport();
  }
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
