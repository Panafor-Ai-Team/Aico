import { openAsBlob } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import formidable from 'formidable';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import urlJoin from 'url-join';

import { fileEnv } from '@/envs/file';

/**
 * Add URL prefix to a file
 * @param file File object
 * @returns File object with URL prefix added
 */
export function addFileUrlPrefix<T extends { url?: string }>(file: T): T {
  // Get the public domain prefix from fileEnv
  const publicDomain = fileEnv.S3_PUBLIC_DOMAIN;

  if (!publicDomain) {
    return file;
  }

  // If the URL is already a full URL, return it directly
  if (file.url && (file.url.startsWith('http://') || file.url.startsWith('https://'))) {
    return file;
  }

  return {
    ...file,
    url: urlJoin(publicDomain, file.url || ''),
  };
}

/**
 * Add URL prefix to an array of files
 * @param files Array of file objects
 * @returns Array of file objects with URL prefix added
 */
export function addFilesUrlPrefix<T extends { path?: string; url?: string }>(files: T[]): T[] {
  return files.map(addFileUrlPrefix);
}

export const MAX_UPLOAD_FILE_BYTES = 1024 ** 3;
// Binary payload and multipart framing are separate limits. Both routes allow
// 1 GiB of file content; filenames, boundaries and text fields have their own allowance.
const MAX_FORM_OVERHEAD = 1024 ** 2;
const MAX_REQUEST_BYTES = MAX_UPLOAD_FILE_BYTES + MAX_FORM_OVERHEAD;
const INPUT_CHUNK_BYTES = 64 * 1024;

export async function withUploadForm<T>(
  c: Context,
  handle: (data: FormData) => Promise<T>,
): Promise<T> {
  const request = c.req.raw;
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data')) {
    throw new HTTPException(400, { message: 'Content-Type must be multipart/form-data' });
  }
  const tooLarge = () =>
    new HTTPException(413, { message: 'Multipart upload exceeds the file or form size limit' });
  if (Number(request.headers.get('content-length')) > MAX_REQUEST_BYTES) throw tooLarge();
  if (!request.body) throw new HTTPException(400, { message: 'Missing multipart request body' });

  const dir = await mkdtemp(path.join(tmpdir(), 'lobechat-upload-'));
  try {
    const parser = formidable({
      allowEmptyFiles: false,
      maxFieldsSize: MAX_FORM_OVERHEAD,
      maxFileSize: MAX_UPLOAD_FILE_BYTES,
      maxFiles: 20,
      maxTotalFileSize: MAX_UPLOAD_FILE_BYTES,
      uploadDir: dir,
    });

    let fileBytes = 0;
    const onPart = parser.onPart.bind(parser);
    parser.onPart = (part) => {
      if (part.mimetype)
        part.on('data', (chunk: Buffer) => {
          fileBytes += chunk.length;
        });
      return onPart(part);
    };

    const source = Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0]);
    // Feed small pieces with backpressure so a malformed header cannot consume
    // the entire binary allowance before Formidable recognizes a file part.
    async function* boundedInput() {
      let received = 0;
      for await (const chunk of source) {
        const bytes = chunk as Buffer;
        for (let i = 0; i < bytes.length; i += INPUT_CHUNK_BYTES) {
          const piece = bytes.subarray(i, i + INPUT_CHUNK_BYTES);
          received += piece.length;
          if (
            received > MAX_REQUEST_BYTES ||
            received - fileBytes > MAX_FORM_OVERHEAD + 2 * INPUT_CHUNK_BYTES
          )
            throw tooLarge();
          yield piece;
        }
      }
    }
    const input = Object.assign(Readable.from(boundedInput(), { highWaterMark: 1 }), {
      headers: { ...Object.fromEntries(request.headers), 'transfer-encoding': 'chunked' },
      method: request.method,
    });

    const data = new FormData();
    try {
      const [fields, files] = await parser.parse(input as unknown as IncomingMessage);
      for (const [name, values] of Object.entries(fields)) {
        for (const value of values ?? []) data.append(name, value);
      }
      for (const [name, entries] of Object.entries(files)) {
        for (const file of entries ?? []) {
          const blob = await openAsBlob(file.filepath, {
            type: file.mimetype || 'application/octet-stream',
          });
          data.append(name, blob, file.originalFilename || file.newFilename);
        }
      }
    } catch (error) {
      if (error instanceof HTTPException) throw error;
      if (error && typeof error === 'object' && 'httpCode' in error && error.httpCode === 413)
        throw tooLarge();
      throw new HTTPException(400, { cause: error, message: 'Invalid multipart request' });
    } finally {
      input.destroy();
      source.destroy();
    }
    return await handle(data);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}
