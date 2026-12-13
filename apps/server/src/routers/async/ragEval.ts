import {
  DEFAULT_EMBEDDING_PROVIDER,
  DEFAULT_PROVIDER,
  toLiveManagedModelId,
} from '@lobechat/business-const';
import { chainAnswerWithContext } from '@lobechat/prompts';
import { EvalEvaluationStatus, RequestTrigger } from '@lobechat/types';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import type OpenAI from 'openai';
import { z } from 'zod';

import { DEFAULT_EMBEDDING_MODEL, DEFAULT_MODEL } from '@/const/settings';
import { ChunkModel } from '@/database/models/chunk';
import { EmbeddingModel } from '@/database/models/embedding';
import { FileModel } from '@/database/models/file';
import {
  EvalDatasetRecordModel,
  EvalEvaluationModel,
  EvaluationRecordModel,
} from '@/database/models/ragEval';
import { evaluationRecords } from '@/database/schemas';
import { asyncAuthedProcedure, asyncRouter as router } from '@/libs/trpc/async';
import { initEmbeddingRuntimeFromDB } from '@/server/modules/ModelRuntime';
import { initServerModelRuntime } from '@/server/services/aico/serverModelRuntime';
import { ChunkService } from '@/server/services/chunk';
import { AsyncTaskError } from '@/types/asyncTask';

const ragEvalProcedure = asyncAuthedProcedure.use(async (opts) => {
  const { ctx } = opts;

  return opts.next({
    ctx: {
      chunkModel: new ChunkModel(ctx.serverDB, ctx.userId),
      chunkService: new ChunkService(ctx.serverDB, ctx.userId),
      datasetRecordModel: new EvalDatasetRecordModel(ctx.serverDB, ctx.userId),
      embeddingModel: new EmbeddingModel(ctx.serverDB, ctx.userId),
      evalRecordModel: new EvaluationRecordModel(ctx.serverDB, ctx.userId),
      evaluationModel: new EvalEvaluationModel(ctx.serverDB, ctx.userId),
      fileModel: new FileModel(ctx.serverDB, ctx.userId),
    },
  });
});

export const ragEvalRouter = router({
  runRecordEvaluation: ragEvalProcedure
    .input(
      z.object({
        evalRecordId: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // System-level async dispatch: resolve workspace from the eval-record row
      // and re-instantiate models so ownership-filtered reads/writes match the
      // record's workspace (the procedure middleware defaults to personal mode).
      const [rawRow] = await ctx.serverDB
        .select({ workspaceId: evaluationRecords.workspaceId })
        .from(evaluationRecords)
        .where(eq(evaluationRecords.id, input.evalRecordId))
        .limit(1);
      const wsId = rawRow?.workspaceId ?? undefined;
      const evalRecordModel = new EvaluationRecordModel(ctx.serverDB, ctx.userId, wsId);
      const evaluationModel = new EvalEvaluationModel(ctx.serverDB, ctx.userId, wsId);
      const datasetRecordModel = new EvalDatasetRecordModel(ctx.serverDB, ctx.userId, wsId);
      const scopedEmbeddingModel = new EmbeddingModel(ctx.serverDB, ctx.userId, wsId);
      const scopedChunkModel = new ChunkModel(ctx.serverDB, ctx.userId, wsId);

      const evalRecord = await evalRecordModel.findById(input.evalRecordId);

      if (!evalRecord) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Evaluation not found' });
      }

      const now = Date.now();
      try {
        const { question } = evalRecord;
        const languageModel = toLiveManagedModelId(evalRecord.languageModel || DEFAULT_MODEL);

        let context = evalRecord.context;
        if (!context?.length) {
          const cached = evalRecord.questionEmbeddingId
            ? await scopedEmbeddingModel.findById(evalRecord.questionEmbeddingId)
            : undefined;
          const queryModel = DEFAULT_EMBEDDING_MODEL;
          // A vector from a different model lives in a different embedding space.
          let queryVector = cached?.model === queryModel ? cached.embeddings : undefined;
          if (!queryVector) {
            const embedder = await initEmbeddingRuntimeFromDB(
              ctx.serverDB,
              ctx.userId,
              DEFAULT_EMBEDDING_PROVIDER,
              wsId,
              { modelId: queryModel },
            );
            const embeddings = await embedder.embeddings(
              { dimensions: 1024, input: question, model: queryModel },
              { metadata: { trigger: RequestTrigger.Eval }, user: ctx.userId },
            );
            queryVector = embeddings?.[0];
            if (!queryVector) throw new Error('Missing question embedding');

            const questionEmbeddingId = await scopedEmbeddingModel.create({
              embeddings: queryVector,
              model: queryModel,
            });
            await evalRecordModel.update(evalRecord.id, {
              embeddingModel: queryModel,
              questionEmbeddingId,
            });
          }

          const datasetRecord = await datasetRecordModel.findById(evalRecord.datasetRecordId);
          const chunks = await scopedChunkModel.semanticSearchForChat({
            embedding: queryVector,
            fileIds: datasetRecord!.referenceFiles!,
            model: queryModel,
            query: evalRecord.question,
          });

          context = chunks.map((item) => item.text).filter(Boolean) as string[];
          await evalRecordModel.update(evalRecord.id, { context });
        }

        // Generate LLM answer
        const { messages } = chainAnswerWithContext({ context, knowledge: [], question });

        const modelRuntime = await initServerModelRuntime({
          db: ctx.serverDB,
          userId: ctx.userId,
          workspaceId: wsId,
          model: languageModel,
          provider: DEFAULT_PROVIDER,
        });
        const response = await modelRuntime.chat(
          {
            messages: messages!,
            model: languageModel,
            responseMode: 'json',
            stream: false,
            temperature: 1,
          },
          { metadata: { trigger: RequestTrigger.Eval } },
        );

        const data = (await response.json()) as OpenAI.ChatCompletion;

        const answer = data.choices[0].message.content;

        await evalRecordModel.update(input.evalRecordId, {
          answer,
          duration: Date.now() - now,
          languageModel,
          status: EvalEvaluationStatus.Success,
        });

        return { success: true };
      } catch (e) {
        await evalRecordModel.update(input.evalRecordId, {
          error: new AsyncTaskError((e as Error).name, (e as Error).message),
          status: EvalEvaluationStatus.Error,
        });

        await evaluationModel.update(evalRecord.evaluationId, {
          status: EvalEvaluationStatus.Error,
        });

        console.error('[RAGEvaluation] error', e);

        return { success: false };
      }
    }),
});
