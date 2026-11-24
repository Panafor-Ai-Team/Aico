import type { IncomingMessage } from 'node:http';
import { Readable, Writable } from 'node:stream';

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

// Larger files use direct-to-storage multipart uploads.
const MAX_MULTIPART_BYTES = 100 * 1024 * 1024;

export async function parseFormData(c: Context): Promise<FormData> {
  const request = c.req.raw;
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data')) {
    throw new HTTPException(400, { message: 'Content-Type must be multipart/form-data' });
  }
  const tooLarge = () => new HTTPException(413, { message: 'Multipart request exceeds 100 MiB' });
  if (Number(request.headers.get('content-length')) > MAX_MULTIPART_BYTES) throw tooLarge();
  if (!request.body) throw new HTTPException(400, { message: 'Missing multipart request body' });

  let received = 0;
  const boundedBody = request.body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > MAX_MULTIPART_BYTES) throw tooLarge();
        controller.enqueue(chunk);
      },
    }),
  );
  const input = Object.assign(
    Readable.fromWeb(boundedBody as Parameters<typeof Readable.fromWeb>[0]),
    {
      headers: { ...Object.fromEntries(request.headers), 'transfer-encoding': 'chunked' },
      method: request.method,
    },
  );

  const parts = new Map<object, BlobPart[]>();
  const parser = formidable({
    allowEmptyFiles: false,
    maxFileSize: MAX_MULTIPART_BYTES,
    maxFiles: 20,
    fileWriteStreamHandler(file) {
      const chunks: BlobPart[] = [];
      if (!file) throw new Error('Missing multipart file');
      parts.set(file, chunks);
      return new Writable({
        write(chunk: Buffer<ArrayBuffer>, _encoding, callback) {
          chunks.push(chunk);
          callback();
        },
      });
    },
  });
  try {
    const [fields, files] = await parser.parse(input as unknown as IncomingMessage);
    const data = new FormData();
    for (const [name, values] of Object.entries(fields)) {
      for (const value of values ?? []) data.append(name, value);
    }
    for (const [name, entries] of Object.entries(files)) {
      for (const file of entries ?? []) {
        const chunks = parts.get(file);
        if (!chunks) throw new Error('Multipart file data missing');
        data.append(
          name,
          new File(chunks, file.originalFilename || file.newFilename, {
            type: file.mimetype || 'application/octet-stream',
          }),
        );
      }
    }
    return data;
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    if (error && typeof error === 'object' && 'httpCode' in error && error.httpCode === 413)
      throw tooLarge();
    throw new HTTPException(400, { cause: error, message: 'Invalid multipart request' });
  } finally {
    input.destroy();
  }
}
