// @vitest-environment node
import { TRPCError } from '@trpc/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EvalDatasetRecordModel,
  EvalEvaluationModel,
  EvaluationRecordModel,
} from '@/database/models/ragEval';

import { ragEvalRouter } from '../ragEval';

const stub = vi.hoisted(() => ({
  chat: vi.fn(async () => Response.json({ choices: [{ message: { content: 'answer' } }] })),
  embed: vi.fn(async () => [[0.1]]),
  find: vi.fn(),
  initEmbedding: vi.fn(),
  initGeneration: vi.fn(),
  search: vi.fn(async () => [{ text: 'reference' }]),
  update: vi.fn(),
}));

vi.mock('@/database/models/chunk', () => ({
  ChunkModel: vi.fn(function () {
    return { semanticSearchForChat: stub.search };
  }),
}));
vi.mock('@/database/models/embedding', () => ({
  EmbeddingModel: vi.fn(function () {
    return {
      create: vi.fn(async () => 'embedding'),
      findById: vi.fn(async () => ({ model: 'openai/text-embedding-3-small', embeddings: [0.2] })),
    };
  }),
}));
vi.mock('@/database/models/file', () => ({
  FileModel: vi.fn(function () {
    return {};
  }),
}));
vi.mock('@/database/models/ragEval', () => ({
  EvalDatasetRecordModel: vi.fn(function () {
    return { findById: vi.fn(async () => ({ referenceFiles: ['file'] })) };
  }),
  EvalEvaluationModel: vi.fn(function () {
    return { update: vi.fn() };
  }),
  EvaluationRecordModel: vi.fn(function () {
    return { findById: stub.find, update: stub.update };
  }),
}));
vi.mock('@/server/modules/ModelRuntime', () => ({
  initEmbeddingRuntimeFromDB: stub.initEmbedding,
  initModelRuntimeFromDB: vi.fn(),
}));
vi.mock('@/server/services/aico/serverModelRuntime', () => ({
  initServerModelRuntime: stub.initGeneration,
}));
vi.mock('@/server/services/chunk', () => ({
  ChunkService: vi.fn(function () {
    return {};
  }),
}));

vi.mock('@/libs/trpc/async', async () => {
  const init = await vi.importActual<{ asyncTrpc: any }>('@/libs/trpc/async/init');
  const { asyncTrpc } = init;
  return {
    asyncAuthedProcedure: asyncTrpc.procedure,
    asyncRouter: asyncTrpc.router,
    createAsyncCallerFactory: asyncTrpc.createCallerFactory,
    publicProcedure: asyncTrpc.procedure,
  };
});

describe('ragEvalRouter.runRecordEvaluation', () => {
  const userId = 'user_test';
  const serverDB = {
    select: vi.fn(function () {
      return {
        from: vi.fn(function () {
          return {
            where: vi.fn(function () {
              return {
                limit: vi.fn().mockResolvedValue([{ workspaceId: 'workspace-1' }]),
              };
            }),
          };
        }),
      };
    }),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses Gemini for retrieval and CVC for answers, including old saved model ids', async () => {
    stub.initEmbedding.mockResolvedValue({ embeddings: stub.embed });
    stub.initGeneration.mockResolvedValue({ chat: stub.chat });
    stub.find.mockResolvedValueOnce({
      datasetRecordId: 'dataset',
      id: 'record',
      question: 'question',
      questionEmbeddingId: 'old-vector',
      embeddingModel: 'openai/text-embedding-3-small',
      languageModel: 'openai/gpt-4o-mini',
    });
    const caller = ragEvalRouter.createCaller({ serverDB, userId } as any);
    expect(await caller.runRecordEvaluation({ evalRecordId: 'record' })).toEqual({ success: true });
    expect(stub.initEmbedding).toHaveBeenCalledWith(serverDB, userId, 'openrouter', 'workspace-1', {
      modelId: 'google/gemini-embedding-2',
    });
    expect(stub.embed).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'google/gemini-embedding-2' }),
      expect.anything(),
    );
    expect(stub.search).toHaveBeenCalledWith(
      expect.objectContaining({ embedding: [0.1], model: 'google/gemini-embedding-2' }),
    );
    expect(stub.initGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'glm-5.3-flash',
        provider: 'cheapvibecode',
        workspaceId: 'workspace-1',
      }),
    );
    expect(stub.chat).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'glm-5.3-flash' }),
      expect.anything(),
    );
  });

  it('resolves workspaceId from the evaluation record before reading scoped models', async () => {
    const caller = ragEvalRouter.createCaller({ serverDB, userId } as any);

    await expect(caller.runRecordEvaluation({ evalRecordId: 'eval-record-1' })).rejects.toThrow(
      TRPCError,
    );

    expect(EvaluationRecordModel).toHaveBeenCalledWith(serverDB, userId, 'workspace-1');
    expect(EvalEvaluationModel).toHaveBeenCalledWith(serverDB, userId, 'workspace-1');
    expect(EvalDatasetRecordModel).toHaveBeenCalledWith(serverDB, userId, 'workspace-1');
  });
});
