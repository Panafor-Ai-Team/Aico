import {
  MAX_ASSISTANT_SOURCE_LENGTH,
  validAssistantSource,
} from '@lobechat/utils/orgAssistantSource';
import { TRPCError } from '@trpc/server';
import { and, eq, isNotNull } from 'drizzle-orm';
import { z } from 'zod';

import {
  assistantLibrary,
  changeAssistant,
  memberAssistantHistory,
  readAssistantSource,
} from '@/database/models/organization/assistantLibrary';
import { listAssigned, ownAssistantHistory } from '@/database/models/organization/assistants';
import { orgAssistantTurns } from '@/database/schemas/aico/assistants';
import { aicoEnv } from '@/envs/aico';
import { isLedgerAuthoritative } from '@/server/services/aico/ledger/state';
import { assistantRunsEnabled, runOrgAssistant } from '@/server/services/aico/org/assistantRuntime';

import { orgProcedure } from './procedure';

const identity = z.string().trim().min(1).max(128);
const generation = z.number().int().positive();
const revision = { id: z.string().uuid(), version: generation };
const name = z.string().trim().min(1).max(100);
const settings = z
  .object({
    name,
    model: identity,
    instructions: z.string().trim().min(1).max(8000),
    source: z.string().max(MAX_ASSISTANT_SOURCE_LENGTH).refine(validAssistantSource),
    sourceApproved: z.boolean().optional(),
    category: z.enum([
      'general',
      'correspondence',
      'sales_support',
      'marketing',
      'hr',
      'data_analysis',
    ]),
    template: z
      .enum(['sales', 'support', 'marketing', 'hr', 'correspondence', 'spreadsheets', 'meetings'])
      .nullable(),
  })
  .strict();
const target = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('organization') }).strict(),
  z.object({ scope: z.literal('team'), teamId: identity }).strict(),
  z.object({ scope: z.literal('member'), memberId: identity, generation }).strict(),
]);
const change = z.discriminatedUnion('kind', [
  z.object({ orgId: identity, kind: z.literal('create'), settings }).strict(),
  z.object({ orgId: identity, ...revision, kind: z.literal('edit'), settings }).strict(),
  z.object({ orgId: identity, ...revision, kind: z.literal('duplicate'), name }).strict(),
  z.object({ orgId: identity, ...revision, kind: z.literal('disable') }).strict(),
  z.object({ orgId: identity, ...revision, kind: z.literal('revokeSource') }).strict(),
  z
    .object({
      orgId: identity,
      ...revision,
      kind: z.literal('transfer'),
      editorId: identity,
      generation,
    })
    .strict(),
  z.object({ orgId: identity, ...revision, kind: z.literal('assign'), target }).strict(),
  z
    .object({
      orgId: identity,
      ...revision,
      kind: z.literal('unassign'),
      grantId: z.string().uuid(),
    })
    .strict(),
]);

const workspace = orgProcedure.use(async ({ next }) => {
  if (!aicoEnv.AICO_ORG_WORKSPACE) throw new TRPCError({ code: 'NOT_FOUND' });
  const result = await next();
  if (!result.ok) {
    // Database/provider errors can contain prompts, credentials or SQL parameters.
    throw new TRPCError({ code: 'FORBIDDEN', message: 'ASSISTANT_UNAVAILABLE' });
  }
  return result;
});

export const assistantProcedures = {
  listOrgAssistantLibrary: workspace
    .input(z.object({ orgId: identity, teamId: identity.optional() }).strict())
    .query(({ ctx, input }) =>
      ctx.serverDB.transaction(
        (tx) => assistantLibrary(tx, ctx.userId, input.orgId, input.teamId),
        { isolationLevel: 'repeatable read' },
      ),
    ),
  memberAssistantHistory: workspace
    .input(z.object({ orgId: identity, memberId: identity }).strict())
    .query(({ ctx, input }) =>
      memberAssistantHistory(ctx.serverDB, ctx.userId, input.orgId, input.memberId),
    ),
  // A POST keeps the review out of HTTP and library query caches.
  reviewOrgAssistantSource: workspace
    .input(z.object({ orgId: identity, ...revision }).strict())
    .mutation(({ ctx, input }) =>
      ctx.serverDB.transaction((tx) => readAssistantSource(tx, ctx.userId, input)),
    ),
  changeOrgAssistant: workspace
    .input(change)
    .mutation(({ ctx, input }) =>
      ctx.serverDB.transaction((tx) => changeAssistant(tx, ctx.userId, input)),
    ),
  listMyAssignedAssistants: orgProcedure
    .input(z.object({ orgId: identity.optional() }).strict().optional())
    .query(async ({ ctx, input }) => {
      if (!aicoEnv.AICO_ORG_WORKSPACE) return { assigned: [], hasHistory: false, enabled: false };
      const enabled =
        assistantRunsEnabled() && (await isLedgerAuthoritative(ctx.serverDB).catch(() => false));
      const assigned = enabled
        ? await ctx.serverDB.transaction((tx) => listAssigned(tx, ctx.userId, input?.orgId), {
            isolationLevel: 'repeatable read',
          })
        : [];
      const [history] = await ctx.serverDB
        .select({ id: orgAssistantTurns.id })
        .from(orgAssistantTurns)
        .where(and(eq(orgAssistantTurns.userId, ctx.userId), isNotNull(orgAssistantTurns.reply)))
        .limit(1);
      return { assigned, hasHistory: Boolean(history), enabled };
    }),
  myAssistantHistory: workspace
    .input(
      z
        .object({
          assistantId: z.string().uuid().optional(),
          offset: z.number().int().nonnegative().max(1000000).default(0),
        })
        .strict(),
    )
    .query(({ ctx, input }) =>
      ownAssistantHistory(ctx.serverDB, ctx.userId, input.assistantId, input.offset),
    ),
  runOrgAssistant: workspace
    .input(
      z
        .object({
          ...revision,
          orgId: identity,
          billingSource: z.literal('organization'),
          prompt: z.string().trim().min(1).max(4000),
          requestId: z.string().uuid(),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) => runOrgAssistant(ctx.serverDB, ctx.userId, input)),
};
