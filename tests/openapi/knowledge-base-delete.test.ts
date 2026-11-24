import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LobeChatDatabase } from '@/database/type';
import { FileService } from '@/server/services/file';

import { KnowledgeBaseService } from '../../packages/openapi/src/services/knowledge-base.service';

vi.mock('@/server/services/file');

describe('KnowledgeBaseService.deleteKnowledgeBase', () => {
  let db: LobeChatDatabase;
  let deleteStorageSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    db = {
      query: {
        knowledgeBases: {
          findFirst: vi.fn().mockResolvedValue({ id: 'kb-1', userId: 'user-1' }),
        },
      },
    } as unknown as LobeChatDatabase;

    deleteStorageSpy = vi.fn().mockResolvedValue(undefined);
    vi.mocked(FileService).mockImplementation(
      () => ({ deleteStorageForRemovedFiles: deleteStorageSpy }) as any,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const createService = () => {
    const service = new KnowledgeBaseService(db, 'user-1');

    vi.spyOn(service as any, 'log').mockImplementation(() => {});
    vi.spyOn(service as any, 'resolveOperationPermission').mockResolvedValue({
      isPermitted: true,
      message: '',
    });

    return service;
  };

  it('should always delete exclusive files together with the knowledge base', async () => {
    const service = createService();
    const deleteWithFilesSpy = vi.fn().mockResolvedValue({
      deletedFiles: [],
    });

    Reflect.set(service, 'knowledgeBaseModel', {
      deleteWithFiles: deleteWithFilesSpy,
    });

    await expect(service.deleteKnowledgeBase('kb-1')).resolves.toEqual({
      message: 'Knowledge base deleted successfully',
      success: true,
    });

    expect(deleteWithFilesSpy).toHaveBeenCalledWith('kb-1');
    expect(deleteStorageSpy).not.toHaveBeenCalled();
  });

  it('passes both removed storage keys to reference-checked cleanup', async () => {
    const service = createService();
    const deletedFiles = [{ globalFileUrl: 'global/a.pdf', id: 'file-1', url: 'personal/a.pdf' }];

    Reflect.set(service, 'knowledgeBaseModel', {
      deleteWithFiles: vi.fn().mockResolvedValue({ deletedFiles }),
    });

    await service.deleteKnowledgeBase('kb-1');

    expect(deleteStorageSpy).toHaveBeenCalledWith(deletedFiles);
  });
});
