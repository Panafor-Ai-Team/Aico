import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { type actionCatalog, chatInput } from '@/server/services/aico/org/managerChat';
import { managerQuestion, selectManagerTool } from '@/server/services/aico/org/managerQuestions';
import {
  answerManager,
  chatWithManager,
  deleteManagerThread,
  managerTool,
  readManagerHistory,
  requireManagerAnswer,
} from '@/server/services/aico/org/orgAiManagerService';
import { readRecommendations } from '@/server/services/aico/org/orgRecommendations';
import {
  authorizeReport,
  denyReport,
  readOrgReport,
  reportingEnabled,
  reportInput,
  reportScope,
} from '@/server/services/aico/org/orgReportingService';
import { exportReport } from '@/server/services/aico/org/reportExport';
import { reportPreferences } from '@/server/services/aico/org/reportingJobs';

import { orgProcedure } from './procedure';

const procedure = orgProcedure.use(async ({ next }) => {
  if (!reportingEnabled()) denyReport();
  const result = await next();
  if (!result.ok && result.error.code === 'INTERNAL_SERVER_ERROR') {
    if (result.error.cause?.message === 'ORG_MEMBERSHIP_REQUIRED') denyReport();
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'REPORT_UNAVAILABLE' });
  }
  return result;
});
const orgOnly = reportScope.pick({ orgId: true });
const threadId = z.string().uuid();

const setOrgReportPreferences = procedure
  .input(
    orgOnly.extend({
      cadence: z.enum(['off', 'weekly', 'monthly']),
      threshold: z.number().int().safe().positive().nullable(),
    }),
  )
  .mutation(({ ctx, input: { orgId, ...preferences } }) =>
    ctx.serverDB.transaction((tx) => reportPreferences(tx, ctx.userId, orgId, preferences)),
  );

export const reportingProcedures = (procedures: Parameters<typeof actionCatalog>[1]) => ({
  askOrgManager: procedure
    .input(
      z
        .object({
          query: reportInput,
          tool: managerTool.optional(),
          question: managerQuestion.optional(),
          threadId: threadId.optional(),
        })
        .strict()
        .refine(({ tool, question }) => (tool === undefined) !== (question === undefined), {
          message: 'SELECT_ONE_MANAGER_INPUT',
        }),
    )
    .mutation(({ ctx, input }) =>
      answerManager(
        ctx.serverDB,
        ctx.userId,
        input.query,
        input.tool ?? selectManagerTool(input.question!, input.query),
        input.threadId,
      ),
    ),
  chatWithOrgManager: procedure
    .input(
      chatInput
        .extend({ query: reportInput, tool: managerTool.optional(), threadId: threadId.optional() })
        .strict(),
    )
    .mutation(({ ctx, input }) => {
      let tool = input.tool;
      if (!tool) {
        // A report card is optional context, never a gate on free-form questions.
        try {
          tool = selectManagerTool(input.question, input.query);
        } catch {
          tool = 'summary';
        }
      }
      return chatWithManager(
        ctx.serverDB,
        ctx.userId,
        input.query,
        tool,
        input,
        { ...procedures, setOrgReportPreferences },
        input.threadId,
      );
    }),
  deleteOrgManagerThread: procedure
    .input(reportScope.extend({ threadId }))
    .mutation(({ ctx, input }) =>
      ctx.serverDB.transaction(async (tx) =>
        deleteManagerThread(tx, await authorizeReport(tx, ctx.userId, input), input.threadId),
      ),
    ),
  exportOrgReport: procedure
    .input(
      z
        .object({
          query: reportInput,
          revision: z.string().regex(/^[a-f0-9]{64}$/),
          format: z.enum(['pdf', 'xlsx']),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      exportReport(ctx.serverDB, ctx.userId, input.query, input.revision, input.format),
    ),
  getOrgManagerHistory: procedure.input(reportScope).query(({ ctx, input }) =>
    ctx.serverDB.transaction(async (tx) => {
      const access = await authorizeReport(tx, ctx.userId, input);
      const rows = await readManagerHistory(tx, access);
      const current = await authorizeReport(tx, ctx.userId, input);
      if (JSON.stringify(current) !== JSON.stringify(access)) denyReport();
      return rows;
    }),
  ),
  getOrgRecommendations: procedure
    .input(
      reportScope.extend({
        cursor: z.string().min(1).max(128).optional(),
        answerId: threadId.optional(),
      }),
    )
    .query(({ ctx, input }) =>
      ctx.serverDB.transaction(async (tx) => {
        const access = await authorizeReport(tx, ctx.userId, input);
        const results = await readRecommendations(tx, access, input.cursor);
        const current = await authorizeReport(tx, ctx.userId, input);
        if (JSON.stringify(current) !== JSON.stringify(access)) denyReport();
        if (input.answerId) await requireManagerAnswer(tx, current, input.answerId);
        return results;
      }),
    ),
  getOrgReport: procedure
    .input(reportInput.extend({ answerId: threadId.optional() }))
    .query(({ ctx, input: { answerId, ...input } }) =>
      ctx.serverDB.transaction(async (tx) => {
        const { access, report } = await readOrgReport(tx, ctx.userId, input);
        if (answerId) await requireManagerAnswer(tx, access, answerId, input);
        return report;
      }),
    ),
  getOrgReportPreferences: procedure
    .input(orgOnly)
    .query(({ ctx, input }) =>
      ctx.serverDB.transaction((tx) => reportPreferences(tx, ctx.userId, input.orgId)),
    ),
  setOrgReportPreferences,
});
