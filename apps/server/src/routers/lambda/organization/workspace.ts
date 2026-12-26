import { TRPCError } from '@trpc/server';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import { OrganizationModel } from '@/database/models/organization';
import { editWorkspace } from '@/database/models/organization/edits';
import { audit, requireManager, setTeamLimits } from '@/database/models/organization/governance';
import { decideQuota, requestQuota } from '@/database/models/organization/requests';
import {
  readWorkspace,
  removeFromWorkspace,
  setAdmin,
  type Target,
  targetScope,
  transferOwner,
  withActor,
} from '@/database/models/organization/workspace';
import { organizations, organizationTeamAdmins } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';
import { aicoEnv } from '@/envs/aico';
import { isLedgerAuthoritative, isLedgerPaused } from '@/server/services/aico/ledger/state';
import { AicoOpenRouterKeyService } from '@/server/services/openrouter/keyService';

import { orgProcedure } from './procedure';

const id = z.string().trim().min(1).max(128);
const org = z.object({ orgId: id });
const member = org.extend({ memberId: id, generation: z.number().int().positive() });
const amount = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const period = z.enum(['daily', 'weekly', 'monthly']);
const reason = z.string().trim().max(500).optional();
const edit = org.extend({
  memberIds: z.array(id).min(1).max(100),
  amount: amount.optional(),
  period: period.optional(),
  teamId: id.optional(),
});
const confirmed = member.extend({ confirm: z.literal(true) });
const safe = orgProcedure.use(async ({ next }) => {
  const result = await next();
  if (!result.ok && result.error.code === 'INTERNAL_SERVER_ERROR') {
    const cause = result.error.cause?.message ?? '';
    if (
      [
        'STALE_GRANT',
        'STALE_PREVIEW',
        'INVALID_AMOUNT',
        'INVALID_PERIOD',
        'REQUEST_PENDING',
        'REQUEST_UNAVAILABLE',
        'SELF_APPROVAL_FORBIDDEN',
        'TEAM_CAP_REQUIRED',
        'TEAM_CAP_EXCEEDED',
        'TEAM_SEATS_EXCEEDED',
        'ESCALATION_REQUIRED',
        'INSUFFICIENT_ORG_BALANCE',
        'STALE_MEMBERSHIP',
        'REVIEW_GRANT',
        'EXACT_AMOUNT_REQUIRED',
        'INVALID_EDIT',
      ].includes(cause)
    )
      throw new TRPCError({ code: 'BAD_REQUEST', message: cause });
    throw new TRPCError({ code: 'FORBIDDEN', message: 'WORKSPACE_UNAVAILABLE' });
  }
  return result;
});
const enabled = safe.use(({ next }) => {
  if (!aicoEnv.AICO_ORG_WORKSPACE) throw new TRPCError({ code: 'NOT_FOUND' });
  return next();
});
// Assistant runs have their own rollout switch. They require a working ledger,
// but enabling them must never authorize new quota grants.
export const workspaceLedgerReady = async (db: LobeChatDatabase) =>
  aicoEnv.AICO_ORG_WORKSPACE && (await isLedgerAuthoritative(db)) && !(await isLedgerPaused(db));

export const workspaceFundingEnabled = async (db: LobeChatDatabase) =>
  aicoEnv.AICO_ORG_FINANCIAL_MUTATIONS === true && (await workspaceLedgerReady(db));

const funded = enabled.use(async ({ ctx, next }) => {
  if (!aicoEnv.AICO_ORG_FINANCIAL_MUTATIONS)
    throw new TRPCError({ code: 'FORBIDDEN', message: 'FUNDING_DISABLED' });
  if (!(await workspaceLedgerReady(ctx.serverDB)))
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'LEDGER_REQUIRED' });
  return next();
});

export const workspaceProcedures = {
  workspace: safe.input(org).query(async ({ ctx, input }) => {
    if (!aicoEnv.AICO_ORG_WORKSPACE) return null;
    const reportingEnabled = aicoEnv.AICO_ORG_USAGE_ATTRIBUTION && aicoEnv.AICO_ORG_REPORTS_ENABLED;
    const snapshot = await ctx.serverDB.transaction(
      (tx) => readWorkspace(tx, input.orgId, ctx.userId),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    const ledgerReady = await workspaceLedgerReady(ctx.serverDB);
    return {
      ...snapshot,
      fundingEnabled: aicoEnv.AICO_ORG_FINANCIAL_MUTATIONS === true && ledgerReady,
      reportingEnabled,
      aiManagerEnabled: reportingEnabled && aicoEnv.AICO_ORG_AI_MANAGER_ENABLED,
      aiManagerChatEnabled:
        reportingEnabled &&
        ledgerReady &&
        aicoEnv.AICO_ORG_AI_MANAGER_ENABLED &&
        aicoEnv.AICO_ORG_AI_MANAGER_CHAT_ENABLED,
      assistantsEnabled:
        aicoEnv.AICO_ORG_USAGE_ATTRIBUTION && aicoEnv.AICO_ORG_ASSISTANT_RUNS && ledgerReady,
    };
  }),
  requestQuota: funded
    .input(
      org.extend({
        rate: z.union([z.literal(25), z.literal(50), z.literal(100)]).optional(),
        reason,
      }),
    )
    .mutation(({ ctx, input }) => requestQuota(ctx.serverDB, ctx.userId, input)),
  decideQuota: funded
    .input(
      org.extend({
        requestId: z.string().uuid(),
        decision: z.enum(['approve', 'cancel', 'reject', 'escalate']),
        amount: amount.optional(),
        period: period.optional(),
        permanent: z.boolean().optional(),
        confirmSelf: z.boolean().optional(),
        reason,
      }),
    )
    .mutation(({ ctx, input }) => decideQuota(ctx.serverDB, ctx.userId, input)),
  setTeamLimits: enabled
    .input(
      org.extend({
        teamId: id,
        revision: z.number().int().nonnegative(),
        seats: z.number().int().positive().max(2147483647).nullable(),
        cap: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
        delegate: z.boolean(),
        teamType: z.string().trim().max(80).nullable().optional(),
        defaultAmount: amount.nullable().optional(),
        defaultPeriod: period.nullable().optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      withActor(
        ctx.serverDB,
        input.orgId,
        ctx.userId,
        [],
        (tx, actor) => setTeamLimits(tx, actor, input),
        [input.teamId],
      ),
    ),
  setTeamAdmin: enabled
    .input(member.extend({ teamId: id, enabled: z.boolean() }))
    .mutation(({ ctx, input }) =>
      withActor(
        ctx.serverDB,
        input.orgId,
        ctx.userId,
        [input.memberId],
        (tx, actor) => setAdmin(tx, actor, input),
        [input.teamId],
      ),
    ),
  setWorkspaceRole: enabled
    .input(confirmed.extend({ role: z.enum(['admin', 'member']) }))
    .mutation(({ ctx, input }) =>
      withActor(ctx.serverDB, input.orgId, ctx.userId, [input.memberId], async (tx, actor) => {
        if (!actor.manager || actor.id === input.memberId)
          throw new TRPCError({ code: 'FORBIDDEN' });
        const target = await targetScope(tx, input);
        if (target.role === 'owner') throw new TRPCError({ code: 'FORBIDDEN' });
        if (target.role === input.role) return;
        await new OrganizationModel(tx).updateMemberRole(input);
        // Clear any live team-admin rows when promoting to or demoting from org admin
        // so neither role transition leaves residual delegated privileges.
        if (input.role === 'admin' || target.role === 'admin') {
          await tx
            .update(organizationTeamAdmins)
            .set({ revokedAt: new Date() })
            .where(
              and(
                eq(organizationTeamAdmins.orgId, input.orgId),
                eq(organizationTeamAdmins.orgMemberId, target.id),
                isNull(organizationTeamAdmins.revokedAt),
              ),
            );
        }
        await audit(tx, input.orgId, actor.id, 'role.' + input.role, target.id);
      }),
    ),
  transferOwnership: enabled
    .input(confirmed)
    .mutation(({ ctx, input }) =>
      withActor(ctx.serverDB, input.orgId, ctx.userId, [input.memberId], (tx, actor) =>
        transferOwner(tx, actor, input),
      ),
    ),
  removeWorkspaceMember: enabled
    .input(confirmed)
    .mutation(({ ctx, input }) =>
      removeAndDisable(ctx.serverDB, ctx.userId, input).then(({ id, status }) => ({ id, status })),
    ),
  previewWorkspaceEdit: funded
    .input(edit.strict())
    .mutation(({ ctx, input }) => editWorkspace(ctx.serverDB, ctx.userId, input)),
  applyWorkspaceEdit: funded
    .input(
      edit
        .extend({ preview: z.string().uuid(), confirmSelf: z.boolean().optional(), reason })
        .strict(),
    )
    .mutation(({ ctx, input }) => editWorkspace(ctx.serverDB, ctx.userId, input)),
  updateWorkspaceSettings: enabled
    .input(
      org.extend({
        zone: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .refine((zone) => {
            try {
              new Intl.DateTimeFormat('en', { timeZone: zone });
              return true;
            } catch {
              return false;
            }
          }),
        notice: z.string().trim().max(80).nullable().optional(),
        alerts: z.object({ balance: z.boolean(), weekly: z.boolean(), monthly: z.boolean() }),
      }),
    )
    .mutation(({ ctx, input }) =>
      withActor(ctx.serverDB, input.orgId, ctx.userId, [], async (tx, actor) => {
        requireManager(actor);
        await tx
          .update(organizations)
          .set({
            reportingTimeZone: input.zone,
            reportingTimeZoneVersion: sql`CASE WHEN ${organizations.reportingTimeZone} IS DISTINCT FROM ${input.zone}
       THEN coalesce(${organizations.reportingTimeZoneVersion},0)+1 ELSE coalesce(${organizations.reportingTimeZoneVersion},1) END`,
            alertSettings: input.alerts,
            privacyNoticeVersion: input.notice || null,
          })
          .where(eq(organizations.id, input.orgId));
        await audit(tx, input.orgId, actor.id, 'settings', input.orgId);
      }),
    ),
};

export async function removeAndDisable(db: LobeChatDatabase, userId: string, input: Target) {
  const { member, original } = await withActor(
    db,
    input.orgId,
    userId,
    [input.memberId],
    async (tx, actor) => {
      const member = await removeFromWorkspace(tx, actor, userId, input);
      const budget = await new OrganizationModel(tx).getMemberBudgetForOrg({
        orgId: input.orgId,
        orgMemberId: member.id,
      });
      return {
        member,
        original:
          budget?.openrouterKeyId && member.status === 'revocation_pending'
            ? { id: budget.id, epoch: budget.ledgerEpoch, revision: budget.grantRevision }
            : null,
      };
    },
  );
  if (original) {
    try {
      await new AicoOpenRouterKeyService(db).disableMemberKey(member.id, original);
    } catch {
      console.warn('[org] Member disable deferred to committed reclaim job');
    }
  }
  return member;
}
