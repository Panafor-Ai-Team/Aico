import { useEffect } from 'react';

import { resourceService } from '@/services/resource';
import { getChunkTargetId, useFileStore } from '@/store/file';
import { AsyncTaskStatus } from '@/types/asyncTask';
import { type FileListItem } from '@/types/files';
import { isPageVisible } from '@/utils/client/pageVisibility';

const IN_FLIGHT = new Set<AsyncTaskStatus>([AsyncTaskStatus.Pending, AsyncTaskStatus.Processing]);

export const useCheckTaskStatus = (data: FileListItem[] | undefined) => {
  const processingFileIds =
    data
      ?.filter(
        (item) =>
          item.sourceType === 'file' &&
          // Embedding tasks start as Pending; polling only Processing left the
          // status stuck on "pending" until a reload.
          (IN_FLIGHT.has(item.chunkingStatus as AsyncTaskStatus) ||
            IN_FLIGHT.has(item.embeddingStatus as AsyncTaskStatus)),
      )
      .map(getChunkTargetId) ?? [];
  const processingKey = processingFileIds.join(',');

  // Poll every 5s to check if chunking/embedding status has changed
  useEffect(() => {
    if (processingFileIds.length === 0) return;

    const interval = setInterval(() => {
      if (!isPageVisible()) return;
      void resourceService
        .getResourceStatusesByIds(processingFileIds)
        .then((items) => {
          useFileStore.getState().patchLocalResourceStatuses(items);
        })
        .catch((error) => {
          console.error('Failed to sync knowledge item statuses:', error);
        });
    }, 5000);

    return () => {
      clearInterval(interval);
    };
  }, [processingKey]);
};
