// @vitest-environment node
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  AbortMultipartUploadCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { S3 } from '@/server/modules/S3';

import { MAX_UPLOAD_FILE_BYTES, withUploadForm } from '../../packages/openapi/src/helpers/file';
import { FileUploadService } from '../../packages/openapi/src/services/file.service';

function multipart(size: number) {
  const header = Buffer.from(
    '--test\r\nContent-Disposition: form-data; name="file"; filename="analysis.txt"\r\nContent-Type: text/plain\r\n\r\n',
  );
  const footer = Buffer.from('\r\n--test--\r\n');
  const block = Buffer.alloc(256 * 1024, 'a');
  const hash = createHash('sha256');
  let sent = 0;
  let started = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!started) {
        started = true;
        controller.enqueue(header);
      } else if (sent < size) {
        const chunk = block.subarray(0, Math.min(block.length, size - sent));
        sent += chunk.length;
        hash.update(chunk);
        controller.enqueue(chunk);
      } else {
        controller.enqueue(footer);
        controller.close();
      }
    },
  });
  return {
    digest: () => hash.digest('hex'),
    request: {
      body,
      duplex: 'half',
      headers: {
        'content-type': 'multipart/form-data; boundary=test',
        ...(size === MAX_UPLOAD_FILE_BYTES && {
          'content-length': String(size + header.length + footer.length),
        }),
      },
      method: 'POST',
    } as RequestInit,
  };
}

describe('OpenAPI file ingestion', () => {
  async function upload(size: number) {
    const storedDigest = createHash('sha256');
    const partSizes: number[] = [];
    let complete = false;
    const server = createServer(async (req, res) => {
      const url = new URL(req.url!, 'http://localhost');
      if (req.method === 'POST' && url.searchParams.has('uploads')) {
        res.end(
          '<InitiateMultipartUploadResult><UploadId>local</UploadId></InitiateMultipartUploadResult>',
        );
      } else if (req.method === 'PUT' && url.searchParams.has('partNumber')) {
        let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          storedDigest.update(chunk);
        }
        partSizes.push(bytes);
        res.setHeader('ETag', `"part-${partSizes.length}"`);
        res.end();
      } else if (req.method === 'POST' && url.searchParams.get('uploadId') === 'local') {
        req.resume();
        complete = true;
        res.end(
          '<CompleteMultipartUploadResult><ETag>"complete"</ETag></CompleteMultipartUploadResult>',
        );
      } else {
        res.writeHead(400).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const storage = new S3('local', 'unused', `http://127.0.0.1:${port}`, {
        bucket: 'fixture',
        forcePathStyle: true,
      });
      const register = vi.fn().mockResolvedValue({ id: 'analysis-file' });
      const service: FileUploadService = Object.assign(Object.create(FileUploadService.prototype), {
        fileModel: { create: register },
        getFileDetail: async (id: string) => ({ file: { id } }),
        log: () => {},
        resolveOperationPermission: async () => ({ isPermitted: true }),
        s3Service: storage,
        userId: 'u',
      });
      const app = new Hono().post('/', (c) =>
        withUploadForm(c, async (form) => {
          const file = form.get('file') as File;
          return c.json(await service.uploadFile(file, { skipDeduplication: true }));
        }),
      );
      const fixture = multipart(size);
      const response = await app.request('/', fixture.request);
      expect(await response.json()).toEqual({ file: { id: 'analysis-file' } });
      const hash = fixture.digest();
      expect(complete).toBe(true);
      expect(storedDigest.digest('hex')).toBe(hash);
      expect(Math.max(...partSizes)).toBeLessThanOrEqual(8 * 1024 ** 2);
      expect(partSizes.reduce((sum, n) => sum + n, 0)).toBe(size);
      expect(register).toHaveBeenCalledWith(
        expect.objectContaining({
          fileHash: hash,
          fileType: 'text/plain',
          name: 'analysis.txt',
          size,
          url: expect.any(String),
        }),
        true,
      );
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }

  it('registers the complete content and hash after bounded multipart storage', async () => {
    await upload(8 * 1024 ** 2 + 17);
  });

  it('aborts an incomplete multipart object when storage fails', async () => {
    const storage = new S3('local', 'unused', 'http://localhost', { bucket: 'fixture' });
    const aborted: string[] = [];
    Reflect.set(storage, 'client', {
      send: async (command: unknown) => {
        if (command instanceof CreateMultipartUploadCommand) return { UploadId: 'unfinished' };
        if (command instanceof UploadPartCommand) throw new Error('storage unavailable');
        if (command instanceof AbortMultipartUploadCommand) {
          aborted.push(command.input.UploadId!);
          return {};
        }
        throw new Error('Unexpected storage command');
      },
    });

    await expect(
      storage.uploadBlob('unpublished', new Blob([new Uint8Array(8 * 1024 ** 2 + 1)])),
    ).rejects.toThrow('storage unavailable');
    expect(aborted).toEqual(['unfinished']);
  });

  it('reclaims the uploaded key when registering the file fails', async () => {
    const uploadBlob = vi.fn().mockResolvedValue(undefined);
    const cleanup = vi.fn().mockResolvedValue(undefined);
    const service: FileUploadService = Object.assign(Object.create(FileUploadService.prototype), {
      coreFileService: { deleteStorageForRemovedFiles: cleanup },
      fileModel: { create: vi.fn().mockRejectedValue(new Error('registration failed')) },
      log: () => {},
      resolveOperationPermission: async () => ({ isPermitted: true }),
      s3Service: { uploadBlob },
      userId: 'u',
    });
    await expect(
      service.uploadFile(new File(['hello'], 'notes.txt'), { skipDeduplication: true }),
    ).rejects.toThrow('registration failed');
    expect(cleanup).toHaveBeenCalledWith([{ url: uploadBlob.mock.calls[0][0] }]);
  });

  // The normal suite exercises the same pipeline. Opt in to writing two GiB of fixtures.
  it.runIf(process.env.TEST_GIB_UPLOAD === '1')(
    'accepts a full GiB plus form framing and rejects one excess file byte',
    async () => {
      await upload(MAX_UPLOAD_FILE_BYTES);
      const app = new Hono().post('/', (c) => withUploadForm(c, async () => c.text('unexpected')));
      expect((await app.request('/', multipart(MAX_UPLOAD_FILE_BYTES + 1).request)).status).toBe(
        413,
      );
    },
    180_000,
  );
});
