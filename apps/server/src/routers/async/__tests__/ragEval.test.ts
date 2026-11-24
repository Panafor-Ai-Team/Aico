// @vitest-environment node
import { TRPCError } from '@trpc/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_EMBEDDING_MODEL } from '@/const/settings';
import {
  EvalDatasetRecordModel,
  EvalEvaluationModel,
  EvaluationRecordModel,
} from '@/database/models/ragEval';

import { ragEvalRouter } from '../ragEval';

const mocks = vi.hoisted(() => ({
  cached: vi.fn(),
  chat: vi.fn(),
  createEmbedding: vi.fn(),
  embed: vi.fn(),
  findRecord: vi.fn(),
  search: vi.fn(),
}));

vi.mock('@/database/models/chunk', () => ({
  ChunkModel: vi.fn(() => ({ semanticSearchForChat: mocks.search })),
}));
vi.mock('@/database/models/embedding', () => ({
  EmbeddingModel: vi.fn(() => ({ create: mocks.createEmbedding, findById: mocks.cached })),
}));
vi.mock('@/database/models/file', () => ({
  FileModel: vi.fn(() => ({})),
}));
vi.mock('@/database/models/ragEval', () => ({
  EvalDatasetRecordModel: vi.fn(() => ({
    findById: vi.fn().mockResolvedValue({ referenceFiles: ['file'] }),
  })),
  EvalEvaluationModel: vi.fn(() => ({ update: vi.fn() })),
  EvaluationRecordModel: vi.fn(() => ({ findById: mocks.findRecord, update: vi.fn() })),
}));
vi.mock('@/server/modules/ModelRuntime', () => ({
  initModelRuntimeFromDB: vi.fn(() => ({ chat: mocks.chat, embeddings: mocks.embed })),
}));
vi.mock('@/server/services/chunk', () => ({
  ChunkService: vi.fn(() => ({})),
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
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn().mockResolvedValue([{ workspaceId: 'workspace-1' }]),
        })),
      })),
    })),
  };

  beforeEach(() => {
    vi.clearAllMocks();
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
  it.each([null, 'original-model'])(
    'uses the known model for a cached question vector (%s)',
    async (model) => {
      mocks.findRecord.mockResolvedValue({
        id: 'record',
        question: 'question',
        questionEmbeddingId: 'old',
      });
      mocks.cached.mockResolvedValue({ embeddings: [1], model });
      mocks.embed.mockResolvedValue([[2]]);
      mocks.createEmbedding.mockResolvedValue('new');
      mocks.search.mockResolvedValue([]);
      mocks.chat.mockResolvedValue(
        Response.json({ choices: [{ message: { content: 'answer' } }] }),
      );

      const caller = ragEvalRouter.createCaller({ serverDB, userId } as any);
      await expect(caller.runRecordEvaluation({ evalRecordId: 'record' })).resolves.toEqual({
        success: true,
      });

      expect(mocks.search).toHaveBeenCalledWith(
        expect.objectContaining({
          embedding: model ? [1] : [2],
          model: model || DEFAULT_EMBEDDING_MODEL,
        }),
      );
      if (model) {
        expect(mocks.embed).not.toHaveBeenCalled();
      } else {
        expect(mocks.createEmbedding).toHaveBeenCalledWith({
          embeddings: [2],
          model: DEFAULT_EMBEDDING_MODEL,
        });
      }
    },
  );
});
