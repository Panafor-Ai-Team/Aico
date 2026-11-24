import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';

import { parseFormData } from './file';

const app = new Hono();
app.post('/', async (context) => {
  const data = await parseFormData(context);
  const file = data.get('file') as File;
  return context.json([file.name, await file.text(), data.getAll('tag')]);
});

describe('multipart upload limits', () => {
  it('preserves file contents and repeated fields', async () => {
    const form = new FormData();
    form.append('file', new File(['hello'], 'notes.txt'));
    form.append('tag', 'a');
    form.append('tag', 'b');
    const response = await app.request('/', { body: form, method: 'POST' });
    expect(await response.json()).toEqual(['notes.txt', 'hello', ['a', 'b']]);
  });

  it('rejects an oversized declared or streamed request', async () => {
    const headers = { 'content-type': 'multipart/form-data; boundary=test' };
    const declared = await app.request('/', {
      headers: { ...headers, 'content-length': String(2 ** 30) },
      method: 'POST',
    });
    expect(declared.status).toBe(413);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(100 * 1024 * 1024 + 1));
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
});
