'use client';

import type { IEditor } from '@lobehub/editor';
import { toast } from '@lobehub/ui';
import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import type { DroppedLocalPath } from '@/components/DragUploadZone';
import { shouldReferenceLocalFile } from '@/components/DragUploadZone/localFileReference';
import { insertLocalPathTags } from '@/features/ChatInput/InputEditor/insertLocalFileTags';
import { useLocalPathReference } from '@/features/Conversation/useLocalPathReference';
import { getElectronLocalFilePath } from '@/utils/electron/localFilePath';

import { useTopicId } from './useTopicId';

export { LOCAL_PATH_REFERENCE_MIN_FILE_SIZE } from '@/components/DragUploadZone/localFileReference';

/** Folder picks call the router once per file; show the notice at most once per burst. */
const NOTICE_THROTTLE_MS = 3000;

export interface PartitionedLargeLocalFiles {
  files: File[];
  localPaths: DroppedLocalPath[];
}

/**
 * Split picked or pasted files into large non-media files that resolve to a local path and files
 * that should still be uploaded. Media keeps uploading so vision/audio models receive it directly.
 */
export const partitionLargeFilesAsLocalPaths = (
  files: File[],
  resolvePath: (file: File) => string | null = getElectronLocalFilePath,
): PartitionedLargeLocalFiles => {
  const result: PartitionedLargeLocalFiles = { files: [], localPaths: [] };

  for (const file of files) {
    const path = shouldReferenceLocalFile(file) ? resolvePath(file) : null;
    if (path) {
      result.localPaths.push({ isDirectory: false, name: file.name, path });
    } else {
      result.files.push(file);
    }
  }

  return result;
};

/**
 * Routes large picked/pasted files (including files inside a picked folder) to `<localFile>`
 * references in the given editor on desktop and returns the files that still need uploading.
 * Outside desktop local execution it returns the input unchanged.
 */
export const useLargeFileLocalPath = (agentId: string, editor: IEditor | undefined) => {
  const { t } = useTranslation('chat');
  const topicId = useTopicId();
  const { enableLocalPathReference } = useLocalPathReference(agentId, topicId);
  const lastNoticeAt = useRef(0);

  return useCallback(
    (files: File[]): File[] => {
      if (!enableLocalPathReference || !editor) return files;

      const partitioned = partitionLargeFilesAsLocalPaths(files);
      if (partitioned.localPaths.length > 0) {
        insertLocalPathTags(editor, partitioned.localPaths);
        // Tell the user why the file shows up as a path chip instead of an upload card.
        if (Date.now() - lastNoticeAt.current > NOTICE_THROTTLE_MS) {
          lastNoticeAt.current = Date.now();
          toast.info(t('upload.localPathReference'));
        }
      }
      return partitioned.files;
    },
    [editor, enableLocalPathReference, t],
  );
};
