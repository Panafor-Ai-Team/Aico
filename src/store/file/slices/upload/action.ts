import { LOBE_CHAT_CLOUD } from '@lobechat/business-const';
import { toast } from '@lobehub/ui/base-ui';
import { t } from 'i18next';
import { sha256 } from 'js-sha256';

import { handleFileUploadError } from '@/business/client/handleFileUploadError';
import { fileService } from '@/services/file';
import { MULTIPART_CHUNK_SIZE, uploadService } from '@/services/upload';
import { type StoreSetter } from '@/store/types';
import { type UploadFileItem } from '@/types/files';
import { getAudioDuration } from '@/utils/client/audioDuration';
import { getImageDimensions } from '@/utils/client/imageDimensions';

import { type FileStore } from '../../store';
import { audioMimeFromExtension } from '../chat/uploadGuard';

type OnStatusUpdate = (
  data:
    | {
        id: string;
        type: 'updateFile';
        value: Partial<UploadFileItem>;
      }
    | {
        id: string;
        type: 'removeFile';
      },
) => void;

interface UploadWithProgressParams {
  abortController?: AbortController;
  file: File;
  /**
   * Additional metadata persisted with the file record. Media capture flows use
   * this for duration/codec while the storage path metadata continues to come
   * from the upload service.
   */
  fileMetadata?: Record<string, unknown>;
  knowledgeBaseId?: string;
  onStatusUpdate?: OnStatusUpdate;
  parentId?: string;
  /**
   * Optional flag to indicate whether to skip the file type check.
   * When set to `true`, any file type checks will be bypassed.
   * Default is `false`, which means file type checks will be performed.
   */
  skipCheckFileType?: boolean;
  /**
   * Optional source identifier for the file (e.g., 'page-editor', 'image_generation')
   */
  source?: string;
  uploadId?: string;
  /**
   * Optional workspace visibility override sent to `file.createFile`. Only
   * meaningful in workspace mode; personal mode ignores it server-side. When
   * omitted the server picks its default (top-level uploads default to
   * `'private'`, children inherit their parent document's visibility).
   */
  visibility?: 'private' | 'public';
}

interface UploadWithProgressResult {
  dimensions?: {
    height: number;
    ratio: number;
    width: number;
  };
  filename?: string;
  id: string;
  url: string;
}

const readUploadInfo = async (file: File, throwIfCancelled: () => void) => {
  const { fileTypeFromBlob, fileTypeFromBuffer } = await import('file-type');
  if (file.size <= MULTIPART_CHUNK_SIZE) {
    const bytes = await file.arrayBuffer();
    return { hash: sha256(bytes), mime: (await fileTypeFromBuffer(bytes))?.mime };
  }

  const hash = sha256.create();
  for (let offset = 0; offset < file.size; offset += MULTIPART_CHUNK_SIZE) {
    throwIfCancelled();
    hash.update(await file.slice(offset, offset + MULTIPART_CHUNK_SIZE).arrayBuffer());
  }
  throwIfCancelled();
  return { hash: hash.hex(), mime: (await fileTypeFromBlob(file))?.mime };
};

/** Same text `uploadService` rejects with when an XHR is aborted. */
const UPLOAD_CANCELLED_MESSAGE = 'Upload cancelled by user';

type ExistingFileMetadata = Record<string, unknown> & { path?: string };

const normalizeExistingFileMetadata = (metadata: unknown): ExistingFileMetadata => {
  // Existing hash records can come from generated assets or older upload paths where metadata is null.
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};

  return metadata as ExistingFileMetadata;
};

type Setter = StoreSetter<FileStore>;

export const createFileUploadSlice = (set: Setter, get: () => FileStore, _api?: unknown) =>
  new FileUploadActionImpl(set, get, _api);

export class FileUploadActionImpl {
  constructor(set: Setter, get: () => FileStore, _api?: unknown) {
    void _api;
    void set;
    void get;
  }

  uploadBase64FileWithProgress = async (
    base64: string,
  ): Promise<UploadWithProgressResult | undefined> => {
    try {
      // Extract image dimensions from base64 data
      const dimensions = await getImageDimensions(base64);

      const { metadata, fileType, size, hash } = await uploadService.uploadBase64ToS3(base64);

      const res = await fileService.createFile({
        fileType,
        hash,
        metadata: { ...metadata, ...dimensions },
        name: metadata.filename,
        size,
        url: metadata.path,
      });
      return { ...res, dimensions, filename: metadata.filename };
    } catch (error) {
      if (handleFileUploadError(error)) return;

      throw error;
    }
  };

  uploadWithProgress = async ({
    file,
    onStatusUpdate,
    knowledgeBaseId,
    skipCheckFileType,
    parentId,
    source,
    uploadId,
    abortController,
    visibility,
    fileMetadata,
  }: UploadWithProgressParams): Promise<UploadWithProgressResult | undefined> => {
    const statusId = uploadId ?? file.name;

    try {
      const throwIfCancelled = () => {
        if (!abortController?.signal.aborted) return;
        onStatusUpdate?.({ id: statusId, type: 'updateFile', value: { status: 'cancelled' } });
        throw new Error(UPLOAD_CANCELLED_MESSAGE);
      };
      throwIfCancelled();
      const { hash, mime } = await readUploadInfo(file, throwIfCancelled);
      const imageMime = mime === 'image/jpg' ? 'image/jpeg' : mime;
      const normalizedFile =
        imageMime?.startsWith('image/') && imageMime !== file.type
          ? new File([file], file.name, { lastModified: file.lastModified, type: imageMime })
          : file;
      const extensionAudioMime = audioMimeFromExtension(normalizedFile.name);
      const audioDurationPromise =
        normalizedFile.type.startsWith('audio/') || extensionAudioMime
          ? getAudioDuration(normalizedFile).catch(() => undefined)
          : undefined;

      // 1. extract image dimensions if applicable
      const dimensions = await getImageDimensions(normalizedFile);

      // 2. check file hash
      throwIfCancelled();
      const checkStatus = await fileService.checkFileHash(hash);
      throwIfCancelled();
      let metadata: ExistingFileMetadata;

      // 3. if file exist, just skip upload
      if (checkStatus.isExist) {
        metadata = normalizeExistingFileMetadata(checkStatus.metadata);
        onStatusUpdate?.({
          id: statusId,
          type: 'updateFile',
          value: { status: 'processing', uploadState: { progress: 100, restTime: 0, speed: 0 } },
        });
      }
      // 3. if file don't exist, need upload files
      else {
        const { data, success } = await uploadService.uploadFileToS3(normalizedFile, {
          abortController,
          onNotSupported: () => {
            onStatusUpdate?.({ id: statusId, type: 'removeFile' });
            toast.info({
              description: t('upload.fileOnlySupportInServerMode', {
                cloud: LOBE_CHAT_CLOUD,
                ext: normalizedFile.name.split('.').pop(),
                ns: 'error',
              }),
              duration: 5000,
            });
          },
          onProgress: (status, upload) => {
            onStatusUpdate?.({
              id: statusId,
              type: 'updateFile',
              value: { status: status === 'success' ? 'processing' : status, uploadState: upload },
            });
          },
          skipCheckFileType,
        });
        if (!success) return;

        metadata = { ...data };
      }

      // 4. use more powerful file type detector to get file type
      let fileType = normalizedFile.type || mime || 'text/plain';

      // Audio containers like .m4a share the ISO-BMFF box with .mp4, so both the browser and
      // byte-sniffing may report an empty or `video/*` mime. Trust the extension to keep these
      // classified (and rendered) as audio.
      if (extensionAudioMime && !fileType.startsWith('audio/')) fileType = extensionAudioMime;

      const durationMs = fileType.startsWith('audio/')
        ? await (audioDurationPromise ?? getAudioDuration(normalizedFile).catch(() => undefined))
        : undefined;

      // A cancel after the bytes were stored (or reused) must not still create
      // the file record and flip the item back to "done".
      throwIfCancelled();

      // 5. create file to db
      // Fall back to the global file URL when legacy/generated metadata has no `path`.
      const fileUrl = metadata.path || checkStatus.url;
      if (!fileUrl) throw new Error('File upload failed: missing file url');

      const data = await fileService.createFile(
        {
          fileType,
          hash,
          metadata: {
            ...fileMetadata,
            ...metadata,
            ...dimensions,
            ...(durationMs === undefined ? {} : { durationMs }),
          },
          name: normalizedFile.name,
          parentId,
          size: normalizedFile.size,
          source,
          url: fileUrl,
          visibility,
        },
        knowledgeBaseId,
      );

      onStatusUpdate?.({
        id: statusId,
        type: 'updateFile',
        value: {
          fileUrl: data.url,
          id: data.id,
          status: 'success',
          uploadState: { progress: 100, restTime: 0, speed: 0 },
        },
      });

      return { ...data, dimensions, filename: normalizedFile.name };
    } catch (error) {
      if (
        handleFileUploadError(error, {
          onUploadBlocked: ({ code, description }) =>
            onStatusUpdate?.({
              id: statusId,
              type: 'updateFile',
              value: { error: description, errorCode: code, status: 'error' },
            }),
        })
      ) {
        return;
      }

      // Anything else used to leave the dock item frozen at its last progress
      // value with no retry. Cancels already set their own status.
      const cancelled =
        abortController?.signal.aborted ||
        (error instanceof Error && error.message === UPLOAD_CANCELLED_MESSAGE);
      if (!cancelled) {
        onStatusUpdate?.({
          id: statusId,
          type: 'updateFile',
          value: { error: t('upload.uploadFailed', { ns: 'error' }), status: 'error' },
        });
      }

      throw error;
    }
  };
}

export type FileUploadAction = Pick<FileUploadActionImpl, keyof FileUploadActionImpl>;
