// @vitest-environment node
import { ASYNC_TASK_TIMEOUT } from '@lobechat/business-config/server';
import { TRPCError } from '@trpc/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AsyncTaskModel } from '@/database/models/asyncTask';
import { ChunkModel } from '@/database/models/chunk';
import { EmbeddingModel } from '@/database/models/embedding';
import { FileModel } from '@/database/models/file';
import { ChunkService } from '@/server/services/chunk';
import { DocumentService } from '@/server/services/document';
import { FileService } from '@/server/services/file';
import { AsyncTaskStatus } from '@/types/asyncTask';

import { fileRouter } from '../file';

vi.mock('@/database/models/asyncTask', () => ({ AsyncTaskModel: vi.fn() }));
vi.mock('@/database/models/chunk', () => ({ ChunkModel: vi.fn() }));
vi.mock('@/database/models/embedding', () => ({ EmbeddingModel: vi.fn() }));
vi.mock('@/database/models/file', () => ({ FileModel: vi.fn() }));
vi.mock('@/server/services/chunk', () => ({ ChunkService: vi.fn() }));
vi.mock('@/server/services/document', () => ({ DocumentService: vi.fn() }));
vi.mock('@/server/services/file', () => ({ FileService: vi.fn() }));
vi.mock('@/business/server/trpc-middlewares/async', () => ({
  checkEmbeddingUsage: async (opts: any) => opts.next({ ctx: opts.ctx }),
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

describe('fileRouter.parseFileToChunks — NoSuchKey + internal:// branches', () => {
  const userId = 'user_test';
  let mockCtx: any;
  let asyncTaskModelMock: any;
  let fileModelMock: any;
  let fileServiceMock: any;
  let chunkServiceMock: any;
  let documentServiceMock: any;
  let chunkModelMock: any;

  beforeEach(() => {
    vi.clearAllMocks();

    asyncTaskModelMock = { findById: vi.fn().mockResolvedValue({ id: 'task_1' }), update: vi.fn() };
    fileModelMock = { findById: vi.fn(), delete: vi.fn() };
    fileServiceMock = {
      downloadStorageFileToLocal: vi.fn(),
      getFileByteArray: vi.fn().mockResolvedValue(Uint8Array.of(10)),
    };
    chunkServiceMock = {
      asyncEmbeddingFileChunks: vi.fn(),
      chunkContent: vi.fn(),
    };
    documentServiceMock = { parseFile: vi.fn() };
    chunkModelMock = { bulkCreate: vi.fn(), bulkCreateUnstructuredChunks: vi.fn() };

    vi.mocked(AsyncTaskModel).mockImplementation(() => asyncTaskModelMock);
    vi.mocked(FileModel).mockImplementation(() => fileModelMock);
    vi.mocked(FileService).mockImplementation(() => fileServiceMock);
    vi.mocked(ChunkService).mockImplementation(() => chunkServiceMock);
    vi.mocked(DocumentService).mockImplementation(() => documentServiceMock);
    vi.mocked(ChunkModel).mockImplementation(() => chunkModelMock);
    vi.mocked(EmbeddingModel).mockImplementation(() => ({}) as any);
    Reflect.set(FileModel, 'getFileById', undefined);

    mockCtx = { serverDB: {}, userId };
  });

  it('does NOT delete the file row when storage returns NoSuchKey; marks task Error and throws', async () => {
    fileModelMock.findById.mockResolvedValue({
      id: 'file_xyz',
      name: 'doc.pdf',
      url: 'https://example.com/doc.pdf',
    });
    fileServiceMock.downloadStorageFileToLocal.mockRejectedValue({ Code: 'NoSuchKey' });

    const caller = fileRouter.createCaller(mockCtx);

    await expect(
      caller.parseFileToChunks({ fileId: 'file_xyz', taskId: 'task_1' }),
    ).rejects.toThrow(TRPCError);

    expect(fileModelMock.delete).not.toHaveBeenCalled();
    expect(asyncTaskModelMock.update).toHaveBeenCalledWith(
      'task_1',
      expect.objectContaining({
        status: AsyncTaskStatus.Error,
        error: expect.objectContaining({
          name: expect.any(String),
        }),
      }),
    );
  });

  it('skips storage fetch and returns gracefully when url is internal://', async () => {
    fileModelMock.findById.mockResolvedValue({
      id: 'file_inline',
      name: 'note',
      url: 'internal://document/placeholder',
    });

    const caller = fileRouter.createCaller(mockCtx);
    const result = await caller.parseFileToChunks({
      fileId: 'file_inline',
      taskId: 'task_2',
    });

    expect(fileServiceMock.downloadStorageFileToLocal).not.toHaveBeenCalled();
    expect(fileModelMock.delete).not.toHaveBeenCalled();
    expect(asyncTaskModelMock.update).toHaveBeenCalledWith(
      'task_2',
      expect.objectContaining({ status: AsyncTaskStatus.Error }),
    );
    expect(result).toMatchObject({ success: false });
  });

  it.each([false, true])(
    'reuses one staged file when document parsing fails=%s',
    async (parseFailure) => {
      const file = {
        id: 'file_xyz',
        name: 'doc.pdf',
        fileType: 'application/pdf',
        url: 'docs/raw',
      };
      const cleanup = vi.fn();
      const filePath = '/tmp/staged/doc.pdf';
      fileModelMock.findById.mockResolvedValue(file);
      fileServiceMock.downloadStorageFileToLocal.mockResolvedValue({ cleanup, file, filePath });
      chunkServiceMock.chunkContent.mockResolvedValue({ chunks: [{ text: 'chapter' }] });
      if (parseFailure)
        documentServiceMock.parseFile.mockRejectedValue(new Error('Preview unavailable'));

      const result = await fileRouter.createCaller(mockCtx).parseFileToChunks({
        fileId: file.id,
        taskId: 'task_1',
        workspaceId: 'workspace-1',
      });

      expect(result).toEqual({ success: true });
      expect(fileServiceMock.getFileByteArray).not.toHaveBeenCalled();
      expect(fileServiceMock.downloadStorageFileToLocal).toHaveBeenCalledExactlyOnceWith(file);
      expect(documentServiceMock.parseFile).toHaveBeenCalledWith({ file, filePath });
      expect(chunkServiceMock.chunkContent).toHaveBeenCalledWith({
        content: { filePath },
        filename: file.name,
        fileType: file.fileType,
      });
      expect(documentServiceMock.parseFile.mock.invocationCallOrder[0]).toBeLessThan(
        chunkServiceMock.chunkContent.mock.invocationCallOrder[0],
      );
      expect(chunkModelMock.bulkCreate).toHaveBeenCalledWith(
        [expect.objectContaining({ text: 'chapter', workspaceId: 'workspace-1' })],
        file.id,
      );
      expect(cleanup).toHaveBeenCalledOnce();
    },
  );

  it('keeps the staged file until the active parser settles after a timeout', async () => {
    vi.useFakeTimers();
    try {
      const cleanup = vi.fn();
      const file = {
        id: 'file_xyz',
        name: 'doc.pdf',
        fileType: 'application/pdf',
        url: 'docs/raw',
      };
      fileModelMock.findById.mockResolvedValue(file);
      fileServiceMock.downloadStorageFileToLocal.mockResolvedValue({
        cleanup,
        file,
        filePath: '/tmp/staged/doc.pdf',
      });
      let finish!: () => void;
      const parsing = new Promise<void>((resolve) => {
        finish = resolve;
      });
      documentServiceMock.parseFile.mockReturnValue(parsing);

      const pending = fileRouter
        .createCaller(mockCtx)
        .parseFileToChunks({ fileId: file.id, taskId: 'task_1' });
      await vi.advanceTimersByTimeAsync(0);
      expect(documentServiceMock.parseFile).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(ASYNC_TASK_TIMEOUT);
      expect(await pending).toMatchObject({ success: false });
      expect(cleanup).not.toHaveBeenCalled();
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(cleanup).toHaveBeenCalledOnce();
      expect(chunkServiceMock.chunkContent).not.toHaveBeenCalled();
      expect(asyncTaskModelMock.update).not.toHaveBeenCalledWith(
        'task_1',
        expect.objectContaining({ status: AsyncTaskStatus.Success }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('resolves workspaceId from the file row when async payload omits it', async () => {
    Reflect.set(
      FileModel,
      'getFileById',
      vi.fn().mockResolvedValue({
        id: 'file_workspace',
        userId,
        workspaceId: 'workspace-1',
      }),
    );
    fileModelMock.findById.mockResolvedValue({
      id: 'file_workspace',
      name: 'workspace note',
      url: 'internal://document/placeholder',
    });

    const caller = fileRouter.createCaller(mockCtx);

    await caller.parseFileToChunks({
      fileId: 'file_workspace',
      taskId: 'task_workspace',
    });

    expect(AsyncTaskModel).toHaveBeenCalledWith(mockCtx.serverDB, userId, 'workspace-1');
    expect(ChunkModel).toHaveBeenCalledWith(mockCtx.serverDB, userId, 'workspace-1');
    expect(ChunkService).toHaveBeenCalledWith(mockCtx.serverDB, userId, 'workspace-1');
    expect(DocumentService).toHaveBeenCalledWith(mockCtx.serverDB, userId, 'workspace-1');
    expect(FileModel).toHaveBeenCalledWith(mockCtx.serverDB, userId, 'workspace-1');
  });

  it('marks task Error and propagates for non-NoSuchKey storage errors (does not delete)', async () => {
    fileModelMock.findById.mockResolvedValue({
      id: 'file_other',
      name: 'doc.pdf',
      url: 'https://example.com/doc.pdf',
    });
    fileServiceMock.downloadStorageFileToLocal.mockRejectedValue({
      Code: 'AccessDenied',
      message: 'forbidden',
    });

    const caller = fileRouter.createCaller(mockCtx);

    await expect(
      caller.parseFileToChunks({ fileId: 'file_other', taskId: 'task_3' }),
    ).rejects.toThrow();

    expect(fileModelMock.delete).not.toHaveBeenCalled();
    expect(asyncTaskModelMock.update).toHaveBeenCalledWith(
      'task_3',
      expect.objectContaining({ status: AsyncTaskStatus.Error }),
    );
  });
});
