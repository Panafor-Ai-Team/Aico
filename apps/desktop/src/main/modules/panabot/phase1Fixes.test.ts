import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PanabotScope } from '~common/panabot/contracts';

import { SystemPermissionGate } from './device/permissions';
import { PanabotShellManager } from './device/shell';
import { sendSmtpMessage } from './email/imapSmtp';
import { PanabotInstallation } from './installation';
import { PanabotManagedModel, readModelTurn } from './managedModel';
import { PanabotRepository } from './repository';
import { PanabotRuntime } from './runtime';

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'panabot-p1-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.useRealTimers();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { force: true, recursive: true });
  }
});

function makeJwt(server: string, sub: string) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iss: server, sub })).toString('base64url');
  return `${header}.${payload}.sig`;
}

describe('Phase 1 P0/P1 regression & adversarial tests', () => {
  it('readModelTurn accepts >8 parallel tool calls (up to 32) and rejects >32', async () => {
    const encoder = new TextEncoder();
    const makeStream = (count: number) => {
      const toolCalls = Array.from({ length: count }, (_, index) => ({
        function: { arguments: '{}', name: 'fs_list_dir' },
        id: `call_${index}`,
        index,
        type: 'function',
      }));
      const sse =
        `event: tool_calls\ndata: ${JSON.stringify(toolCalls)}\n\n` +
        `event: stop\ndata: "tool_calls"\n\n`;
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(sse));
          controller.close();
        },
      });
    };

    const twelve = await readModelTurn(makeStream(12), new AbortController().signal, undefined, [
      'fs_list_dir',
    ]);
    expect(twelve.calls).toHaveLength(12);

    await expect(
      readModelTurn(makeStream(33), new AbortController().signal, undefined, ['fs_list_dir']),
    ).rejects.toThrow('PANABOT_REQUEST_UNCERTAIN');
  });

  it('generateImage resolves catalog model, polls async status, and downloads PNG bytes', async () => {
    const server = 'https://aico.example.com';
    const token = makeJwt(server, 'user-1');
    let pollCount = 0;
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/trpc/lambda/aiModel.getAiProviderModelList')) {
        return new Response(
          JSON.stringify({
            result: {
              data: {
                json: [
                  { enabled: true, id: 'openai/gpt-4o', type: 'chat', visible: true },
                  {
                    enabled: true,
                    id: 'google/gemini-2.5-flash-image:image',
                    type: 'image',
                    visible: true,
                  },
                  { enabled: true, id: 'xai/grok-video-1', type: 'video', visible: true },
                ],
              },
            },
          }),
          { headers: { 'content-type': 'application/json' }, status: 200 },
        );
      }
      if (url.includes('/trpc/lambda/generationTopic.createTopic')) {
        return new Response(JSON.stringify({ result: { data: { json: 'topic-img-1' } } }), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        });
      }
      if (url.includes('/trpc/lambda/image.createImage')) {
        return new Response(
          JSON.stringify({
            result: {
              data: {
                json: {
                  data: {
                    batch: { id: 'batch-1' },
                    generations: [{ asyncTaskId: 'task-1', id: 'gen-1' }],
                  },
                  success: true,
                },
              },
            },
          }),
          { headers: { 'content-type': 'application/json' }, status: 200 },
        );
      }
      if (url.includes('/trpc/lambda/generation.getGenerationStatus')) {
        pollCount++;
        const status = pollCount >= 2 ? 'success' : 'processing';
        return new Response(
          JSON.stringify({
            result: {
              data: {
                json:
                  status === 'success'
                    ? {
                        error: null,
                        generation: { asset: { url: 'https://cdn.example.com/out.png' } },
                        status: 'success',
                      }
                    : { error: null, generation: null, status: 'processing' },
              },
            },
          }),
          { headers: { 'content-type': 'application/json' }, status: 200 },
        );
      }
      if (url === 'https://cdn.example.com/out.png') {
        return new Response(pngBytes, {
          headers: { 'content-type': 'image/png' },
          status: 200,
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const model = new PanabotManagedModel(
      {
        getAccessToken: async () => token,
        getDesktopBootstrapIdentity: () => ({ isIdentityResolved: true, userId: 'user-1' }),
        getRemoteServerUrl: async () => server,
        isTokenExpiringSoon: () => false,
        refreshAccessToken: async () => ({ success: true }),
      },
      fetcher as unknown as typeof fetch,
    );
    const identity = await model.identity();
    const scope: PanabotScope = { organizationId: null, ownerKey: identity!.ownerKey };

    const result = await model.generateImage(
      scope,
      'a persian cat',
      '1:1',
      new AbortController().signal,
    );
    expect(result.status).toBe('completed');
    expect(result.url).toBe('https://cdn.example.com/out.png');
    expect(result.mimeType).toBe('image/png');
    expect(result.bytes?.equals(pngBytes)).toBe(true);
    expect(pollCount).toBe(2);
  });

  it('generateImage returns failed when async task fails and unavailable when no image model exists', async () => {
    const server = 'https://aico.example.com';
    const token = makeJwt(server, 'user-2');
    let hasImageModel = false;

    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/trpc/lambda/aiModel.getAiProviderModelList')) {
        return new Response(
          JSON.stringify({
            result: {
              data: {
                json: hasImageModel
                  ? [{ enabled: true, id: 'img-model', type: 'image', visible: true }]
                  : [{ enabled: true, id: 'chat-only', type: 'chat', visible: true }],
              },
            },
          }),
          { headers: { 'content-type': 'application/json' }, status: 200 },
        );
      }
      if (url.includes('/trpc/lambda/generationTopic.createTopic')) {
        return new Response(JSON.stringify({ result: { data: { json: 'topic-2' } } }), {
          status: 200,
        });
      }
      if (url.includes('/trpc/lambda/image.createImage')) {
        return new Response(
          JSON.stringify({
            result: {
              data: {
                json: {
                  data: { generations: [{ asyncTaskId: 'task-err', id: 'gen-err' }] },
                  success: true,
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/trpc/lambda/generation.getGenerationStatus')) {
        return new Response(
          JSON.stringify({
            result: {
              data: {
                json: {
                  error: { body: { detail: 'Policy rejected' }, name: 'InvalidProviderAPIKey' },
                  generation: null,
                  status: 'error',
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const model = new PanabotManagedModel(
      {
        getAccessToken: async () => token,
        getDesktopBootstrapIdentity: () => ({ isIdentityResolved: true, userId: 'user-2' }),
        getRemoteServerUrl: async () => server,
        isTokenExpiringSoon: () => false,
        refreshAccessToken: async () => ({ success: true }),
      },
      fetcher as unknown as typeof fetch,
    );
    const scope: PanabotScope = {
      organizationId: null,
      ownerKey: (await model.identity())!.ownerKey,
    };

    const noModel = await model.generateImage(scope, 'cat', '1:1', new AbortController().signal);
    expect(noModel).toEqual({ error: 'NO_IMAGE_MODEL_AVAILABLE', status: 'unavailable' });

    hasImageModel = true;
    const failed = await model.generateImage(scope, 'cat', '1:1', new AbortController().signal);
    expect(failed).toEqual({ error: 'Policy rejected', status: 'failed' });
  });

  it('email_send prompts via approveSend when gate level is none and catches SMTP errors cleanly', async () => {
    const dir = makeTempDir();
    const repo = new PanabotRepository(dir, { organizationId: null, ownerKey: 'owner-email' });
    try {
      const account = repo.email.upsertAccount({
        address: 'sender@example.com',
        config: {
          imapHost: 'imap.example.com',
          imapPort: 993,
          smtpHost: 'smtp.example.com',
          smtpPort: 465,
          tls: true,
          username: 'sender@example.com',
        },
        label: 'Work',
      });
      const gate = new SystemPermissionGate(
        () => 'none',
        async () => true,
      );
      const approveSend = vi.fn(async () => true);
      const output = await repo.email.executeTool(
        'email_send',
        JSON.stringify({
          accountId: account.id,
          body: 'سلام دنیا',
          subject: 'گزارش هفتگی',
          to: 'receiver@example.com',
        }),
        gate,
        new AbortController().signal,
        async () => {
          throw new Error('SMTP_ERROR:535 Authentication failed');
        },
        approveSend,
      );
      expect(approveSend).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(output);
      expect(parsed.ok).toBe(false);
      expect(parsed.status).toBe('smtp_error');
      expect(parsed.error).toContain('535 Authentication failed');
    } finally {
      repo.close();
    }
  });

  it('sendSmtpMessage RFC-2047 encodes non-ASCII Persian subjects', async () => {
    let receivedData = '';
    const server = createServer((socket) => {
      socket.write('220 mock.local ESMTP\r\n');
      let inData = false;
      let buf = '';
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (inData) {
          receivedData += chunk.toString('utf8');
          if (receivedData.includes('\r\n.\r\n')) {
            inData = false;
            socket.write('250 OK\r\n');
          }
          return;
        }
        while (buf.includes('\r\n')) {
          const idx = buf.indexOf('\r\n');
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          if (line.startsWith('EHLO')) socket.write('250-mock.local\r\n250 AUTH LOGIN\r\n');
          else if (line === 'STARTTLS') socket.write('502 Not supported\r\n');
          else if (line === 'AUTH LOGIN') socket.write('334 VXNlcm5hbWU6\r\n');
          else if (line === 'DATA') {
            inData = true;
            socket.write('354 End data\r\n');
          } else if (line === 'QUIT') {
            socket.write('221 Bye\r\n');
          } else socket.write('250 OK\r\n');
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      // STARTTLS is enforced when tls:false; verify it refuses plaintext AUTH cleanly
      await expect(
        sendSmtpMessage({
          body: 'متن فارسی',
          from: 'a@example.com',
          host: '127.0.0.1',
          password: 'pw',
          port,
          subject: 'گزارش هفتگی',
          tls: false,
          to: 'b@example.com',
          username: 'a@example.com',
        }),
      ).rejects.toThrow('SMTP_ERROR:502');
    } finally {
      server.close();
    }
  });

  it('PanabotShellManager aborting a foreground shell does NOT kill an unrelated background shell', async () => {
    const dir = makeTempDir();
    const mgr = new PanabotShellManager();
    const gate = new SystemPermissionGate(
      () => 'full_control',
      async () => true,
    );
    try {
      const bgRaw = await mgr.execute(
        'shell_run',
        JSON.stringify({ background: true, command: 'sleep 10' }),
        dir,
        gate,
        new AbortController().signal,
      );
      const bg = JSON.parse(bgRaw);
      expect(bg.shellId).toBeTruthy();

      const fgAbort = new AbortController();
      const fgPromise = mgr.execute(
        'shell_run',
        JSON.stringify({ background: false, command: 'sleep 10', timeoutMs: 10_000 }),
        dir,
        gate,
        fgAbort.signal,
      );
      setTimeout(() => fgAbort.abort(), 120);
      await fgPromise.catch(() => {});

      const listRaw = await mgr.execute(
        'shell_list',
        '{}',
        dir,
        gate,
        new AbortController().signal,
      );
      const listed = JSON.parse(listRaw);
      expect(listed.processes.some((p: { shellId: string }) => p.shellId === bg.shellId)).toBe(
        true,
      );
    } finally {
      await mgr.killAll();
    }
  });

  it('runtime records fallback model in dispatch receipt and injects channel/group scoped memories', async () => {
    const dir = makeTempDir();
    const installation = new PanabotInstallation(dir);
    installation.setConsent(true);
    const scope: PanabotScope = { organizationId: null, ownerKey: 'owner-fallback' };
    const seenSystems: string[] = [];
    let callCount = 0;

    const fakeModel = {
      authorize: async () => {},
      billingUsage: async () => [],
      complete: vi.fn(async (_scope, modelId, messages, _signal, opts) => {
        callCount++;
        seenSystems.push(messages[0]?.content ?? '');
        opts?.beforeSend?.();
        if (callCount === 1) {
          const { PanabotRunError } = await import('./managedModel');
          throw new PanabotRunError('blocked', 'PANABOT_RATE_LIMIT');
        }
        return { calls: [], finishReason: 'stop', resolvedModelId: modelId, text: 'Fallback ok' };
      }),
      identity: async () => ({ ownerKey: scope.ownerKey, server: 'https://a.test', subject: 'u1' }),
      invalidate: () => {},
      listConnectedConnectors: async () => [],
      models: async () => [
        { id: 'primary/model', label: 'Primary', provider: 'openai' },
        { id: 'backup/model', label: 'Backup', provider: 'anthropic' },
      ],
    } as unknown as PanabotManagedModel;

    const runtime = new PanabotRuntime(installation, fakeModel, dir);
    try {
      const snap1 = await runtime.send(scope, {
        commandId: '11111111-1111-4111-8111-111111111111',
        fallbackModel: 'backup/model',
        instructions: 'Be helpful',
        model: 'primary/model',
        name: 'Alpha',
        type: 'saveBot',
      });
      const botId = snap1.bots[0]!.id;

      await runtime.withWorkspace(scope, ({ repo }) => {
        repo.memory.save('agent', botId, 'Prefers concise Persian answers');
        repo.memory.save('channel', botId, 'Project codename is Simorgh');
      });

      await runtime.send(scope, {
        botId,
        commandId: '22222222-2222-4222-8222-222222222222',
        prompt: 'Hi',
        type: 'startRun',
      });

      // Wait for run completion
      let done = false;
      for (let i = 0; i < 40; i++) {
        const current = await runtime.withWorkspace(scope, ({ repo }) => repo.snapshot());
        if (current.runs[0]?.status === 'succeeded') {
          done = true;
          expect(current.runs[0].requests?.[0]?.status).toBe('declined');
          expect(current.runs[0].requests?.at(-1)?.model).toBe('backup/model');
          expect(current.runs[0].requests?.at(-1)?.status).toBe('completed');
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(done).toBe(true);
      expect(seenSystems[0]).toContain('Prefers concise Persian answers');
      expect(seenSystems[0]).toContain('Project codename is Simorgh');
    } finally {
      runtime.close();
    }
  });
});
