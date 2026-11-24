// @vitest-environment node
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_UPLOAD_FILE_BYTES, withUploadForm } from './file';

const app = new Hono();
app.post('/', (c) =>
  withUploadForm(c, async (data) => {
    const file = data.get('file') as File;
    return c.json([file.name, await file.text(), data.getAll('tag')]);
  }),
);
app.post('/reject', (c) =>
  withUploadForm(c, async () => {
    throw new HTTPException(422, { message: 'Rejected by file validation' });
  }),
);

describe('multipart upload limits', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'upload-test-'));
    vi.stubEnv('TMPDIR', dir);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    const remaining = await readdir(dir);
    await rm(dir, { force: true, recursive: true });
    expect(remaining).toEqual([]);
  });

  it('preserves file contents and repeated fields', async () => {
    const form = new FormData();
    form.append('file', new File(['hello'], 'notes.txt'));
    form.append('tag', 'a');
    form.append('tag', 'b');
    const response = await app.request('/', { body: form, method: 'POST' });
    expect(await response.json()).toEqual(['notes.txt', 'hello', ['a', 'b']]);
  });

  it('cleans up files when the service rejects a parsed form', async () => {
    const form = new FormData();
    form.append('file', new File(['hello'], 'notes.txt'));
    expect((await app.request('/reject', { body: form, method: 'POST' })).status).toBe(422);
  });

  const headers = { 'content-type': 'multipart/form-data; boundary=test' };
  it('rejects an oversized declared request before reading the body', async () => {
    const declared = await app.request('/', {
      headers: { ...headers, 'content-length': String(MAX_UPLOAD_FILE_BYTES + 1024 ** 2 + 1) },
      method: 'POST',
    });
    expect(declared.status).toBe(413);
  });

  it('rejects an oversized streamed text field without allocating the binary allowance', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          Buffer.from('--test\r\nContent-Disposition: form-data; name="directory"\r\n\r\n'),
        );
        controller.enqueue(Buffer.alloc(2 * 1024 ** 2));
        controller.enqueue(Buffer.from('\r\n--test--\r\n'));
        controller.close();
      },
    });
    const streamed = await app.request('/', {
      body,
      headers,
      method: 'POST',
      duplex: 'half',
    } as RequestInit);
    expect(streamed.status).toBe(413);
  });

  it('removes a staged file if the multipart stream ends early', async () => {
    const result = await app.request('/', {
      body: '--test\r\nContent-Disposition: form-data; name="file"; filename="partial.txt"\r\nContent-Type: text/plain\r\n\r\npartial',
      headers,
      method: 'POST',
    });
    expect(result.status).toBe(400);
  });
});
