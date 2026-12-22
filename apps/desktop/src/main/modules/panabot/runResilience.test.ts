import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PanabotScope } from '~common/panabot/contracts';

import { PanabotInstallation } from './installation';
import {
  type DesktopAccount,
  PanabotManagedModel,
  PanabotRunError,
  readModelTurn,
} from './managedModel';
import { PanabotRuntime } from './runtime';

const frame = (event: string, data: unknown) =>
  `id: 1\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

const rpc = (json: unknown) => JSON.stringify({ result: { data: { json } } });

function jwt(iss: string, sub: string) {
  const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss, sub })}.sig`;
}

describe('PanaBot sudden-stop & run resilience', () => {
  let root: string;
  let server: Server;
  let baseUrl: string;
  let runtime: PanabotRuntime;
  let orgMode: 'active' | 'revoked' | 'unavailable' = 'active';
  let chatHandler: (
    reqBody: { messages: Array<{ content: string; role: string }>; model: string },
    attempt: number,
  ) =>
    | Promise<{ body: string; contentType?: string; status?: number }>
    | { body: string; contentType?: string; status?: number };
  let chatAttempt = 0;

  const account = (): DesktopAccount => ({
    getAccessToken: async () => jwt(baseUrl, 'user-resilience'),
    getDesktopBootstrapIdentity: () => ({ isIdentityResolved: true, userId: 'user-resilience' }),
    getRemoteServerUrl: async () => baseUrl,
    isTokenExpiringSoon: () => false,
    refreshAccessToken: async () => ({ success: true }),
  });

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'panabot-resilience-'));
    orgMode = 'active';
    chatAttempt = 0;
    chatHandler = () => ({
      body: frame('text', 'Done cleanly') + frame('stop', 'stop'),
      status: 200,
    });

    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const rawBody = Buffer.concat(chunks).toString('utf8');

      if (url.pathname === '/webapi/chat/aico') {
        chatAttempt++;
        const result = await chatHandler(JSON.parse(rawBody), chatAttempt);
        const status = result.status ?? 200;
        res.writeHead(status, {
          'Content-Type':
            result.contentType ?? (status === 200 ? 'text/event-stream' : 'application/json'),
        });
        res.end(result.body);
        return;
      }

      const proc = url.pathname.replace(/^\/trpc\/(?:lambda|tools)\//u, '');
      if (proc === 'organization.getMine') {
        if (orgMode === 'unavailable') {
          res.writeHead(503).end('{}');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          rpc(
            orgMode === 'active'
              ? [{ id: 'acme', name: 'Acme Org', slug: 'acme', status: 'active' }]
              : [],
          ),
        );
        return;
      }
      if (proc === 'organization.getMyAllowedModels') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(rpc({ modelIds: ['managed/primary', 'managed/fallback'] }));
        return;
      }
      if (proc === 'aicoBilling.getMyBillingSources') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          rpc({
            sources: [
              {
                hasManagedKey: true,
                isActive: true,
                remainingMicroUsd: '5000000',
                remainingPi: '500',
                source: 'personal',
              },
              {
                hasManagedKey: true,
                isActive: true,
                organizationId: 'acme',
                remainingMicroUsd: '5000000',
                remainingPi: '500',
                source: 'organization',
              },
            ],
            trialActive: true,
          }),
        );
        return;
      }
      if (proc === 'aiModel.getAiProviderModelList') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          rpc([
            {
              displayName: 'Primary',
              enabled: true,
              id: 'managed/primary',
              type: 'chat',
              visible: true,
            },
            {
              displayName: 'Fallback',
              enabled: true,
              id: 'managed/fallback',
              type: 'chat',
              visible: true,
            },
          ]),
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(rpc([]));
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    runtime?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { force: true, recursive: true });
  });

  async function makeRuntime(options?: {
    computerCall?: (name: string, args: string, signal: AbortSignal) => Promise<{ text: string }>;
    navigate?: (url: string) => Promise<{ origin: string; title: string; url: string }>;
  }) {
    const model = new PanabotManagedModel(account(), fetch);
    const computerAbort = new AbortController();
    const computerSession = options?.computerCall
      ? {
          call: options.computerCall,
          signal: computerAbort.signal,
          tools: [
            {
              function: {
                description: 'Click',
                name: 'desktop_click',
                parameters: { properties: {}, type: 'object' },
              },
              type: 'function',
            },
          ],
        }
      : undefined;
    runtime = new PanabotRuntime(
      new PanabotInstallation(root),
      model,
      root,
      undefined,
      options?.navigate
        ? () => ({
            automation: async () =>
              ({
                click: async () => ({ ok: true }),
                closeTab: async () => [],
                fill: async () => ({ ok: true }),
                handoffToHuman: () => ({ origin: '', reason: '', url: '' }),
                listDownloads: () => [],
                listTabs: () => [],
                navigate: options.navigate!,
                openTab: async () => ({ active: true, id: 't1', title: '', url: '' }),
                pressKey: async () => ({ ok: true }),
                readPage: async () => ({ content: '', selectedText: '', title: '', url: '' }),
                screenshot: async () => ({ image: '', title: '', url: '' }),
                scroll: async () => ({ ok: true }),
                selectOption: async () => ({ ok: true }),
                snapshot: async () => ({ snapshot: '', title: '', url: '' }),
                switchTab: () => ({ active: true, id: 't1', title: '', url: '' }),
                waitFor: async () => ({ found: true }),
              }) as never,
            available: () => false,
            read: async () => ({ origin: '', text: '' }),
          })
        : undefined,
      computerSession ? () => computerSession : undefined,
    );
    runtime.setConsent(true);
    return { computerAbort, model };
  }

  async function createScope(organizationId: string | null = null): Promise<PanabotScope> {
    const id = await runtime.model.identity();
    return { organizationId, ownerKey: id!.ownerKey };
  }

  it('uses the saved agent name for introductions and updates it after a rename, including side questions', async () => {
    await makeRuntime();
    const scope = await createScope();
    const { bots } = await runtime.send(scope, {
      commandId: randomUUID(),
      instructions: '',
      model: 'managed/primary',
      name: 'Report writer',
      type: 'saveBot',
    });
    const current = bots[0]!;
    const botId = current.id;
    const prompts: string[] = [];
    chatHandler = ({ messages }) => {
      prompts.push(messages[0]!.content);
      return { body: frame('text', 'I am Pana') + frame('stop', 'stop') };
    };
    const ask = async (prompt: string) => {
      const state = await runtime.send(scope, {
        botId,
        commandId: randomUUID(),
        prompt,
        type: 'startRun',
      });
      const id = state.runs[0]!.id;
      await vi.waitFor(async () => {
        const run = await runtime.withWorkspace(scope, ({ repo }) => repo.getRun(id));
        expect(run?.status).toBe('succeeded');
      });
    };

    await ask('سلام');
    await runtime.send(scope, {
      commandId: randomUUID(),
      expectedRevision: current.revision,
      id: botId,
      instructions: 'Write concise reports.',
      model: current.model,
      name: 'باران & Co',
      type: 'saveBot',
    });
    await ask('اسمت چیه؟');
    await runtime.askSideQuestion(scope, botId, 'Who are you?');

    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toContain('<name>Report writer</name>');
    for (const prompt of prompts.slice(1)) {
      expect(prompt).toContain('<name>باران &amp; Co</name>');
      expect(prompt).not.toContain('Report writer');
      expect(prompt).toContain('Write concise reports.');
    }
  });

  it('isolates recoverable tool exceptions (blocked browser URL, unknown tool, desktop action failure) instead of killing the run', async () => {
    await makeRuntime({
      computerCall: async () => {
        throw new Error('PANABOT_COMPUTER_ACTION');
      },
      navigate: async () => {
        throw new Error('PANABOT_BROWSER_URL');
      },
    });
    const scope = await createScope();
    const saved = await runtime.send(scope, {
      commandId: randomUUID(),
      instructions: 'Be resilient',
      model: 'managed/primary',
      name: 'Resilient Bot',
      type: 'saveBot',
    });
    const botId = saved.bots[0]!.id;

    const toolOutputsSeen: string[] = [];
    chatHandler = ({ messages }) => {
      const toolMsgs = messages.filter((m) => m.role === 'tool');
      if (toolMsgs.length === 0) {
        return {
          body:
            frame('tool_calls', [
              {
                function: { arguments: '{"url":"http://127.0.0.1"}', name: 'browser_navigate' },
                id: 'c1',
                index: 0,
                type: 'function',
              },
              {
                function: { arguments: '{}', name: 'desktop_click' },
                id: 'c2',
                index: 1,
                type: 'function',
              },
              {
                function: { arguments: '{}', name: 'hallucinated_tool' },
                id: 'c3',
                index: 2,
                type: 'function',
              },
            ]) + frame('stop', 'tool_calls'),
        };
      }
      for (const m of toolMsgs) toolOutputsSeen.push(m.content);
      return {
        body: frame('text', 'Recovered from all 3 tool failures!') + frame('stop', 'stop'),
      };
    };

    await runtime.send(scope, {
      botId,
      commandId: randomUUID(),
      prompt: 'Try tools and recover',
      type: 'startRun',
    });

    await vi.waitFor(async () => {
      const snap = await runtime.withWorkspace(scope, ({ repo }) => repo.snapshot());
      expect(snap.runs[0]?.status).toBe('succeeded');
      expect(snap.runs[0]?.result).toBe('Recovered from all 3 tool failures!');
    });

    expect(toolOutputsSeen).toHaveLength(3);
    expect(JSON.parse(toolOutputsSeen[0]!)).toMatchObject({
      error: 'PANABOT_BROWSER_URL',
      status: 'error',
    });
    expect(JSON.parse(toolOutputsSeen[1]!)).toMatchObject({
      error: 'PANABOT_COMPUTER_ACTION',
      status: 'error',
    });
    expect(JSON.parse(toolOutputsSeen[2]!)).toMatchObject({ status: 'unknown_tool' });
  });

  it('auto-retries transient HTTP 503 pre-stream failures and records sanitized errorDetail when persistent', async () => {
    await makeRuntime();
    const scope = await createScope();
    const saved = await runtime.send(scope, {
      commandId: randomUUID(),
      instructions: 'Help',
      model: 'managed/primary',
      name: 'Retry Bot',
      type: 'saveBot',
    });
    const botId = saved.bots[0]!.id;

    // 1. Single transient 503 → auto-retries once and succeeds transparently
    chatHandler = (_body, attempt) =>
      attempt === 1
        ? { body: JSON.stringify({ message: 'Gateway restarting' }), status: 503 }
        : { body: frame('text', 'Succeeded after 503 retry') + frame('stop', 'stop'), status: 200 };

    await runtime.send(scope, {
      botId,
      commandId: randomUUID(),
      prompt: 'Transient test',
      type: 'startRun',
    });

    await vi.waitFor(async () => {
      const snap = await runtime.withWorkspace(scope, ({ repo }) => repo.snapshot());
      expect(snap.runs[0]?.status).toBe('succeeded');
      expect(snap.runs[0]?.result).toBe('Succeeded after 503 retry');
    });
    expect(chatAttempt).toBe(2);

    // 2. Persistent 503 → fails cleanly with PANABOT_UNAVAILABLE + errorDetail + declined receipt
    chatHandler = () => ({
      body: JSON.stringify({ body: { message: 'Upstream gateway busy' } }),
      status: 503,
    });

    await runtime.send(scope, {
      botId,
      commandId: randomUUID(),
      prompt: 'Persistent 503 test',
      type: 'startRun',
    });

    await vi.waitFor(async () => {
      const snap = await runtime.withWorkspace(scope, ({ repo }) => repo.snapshot());
      const second = snap.runs.find((r) => r.prompt === 'Persistent 503 test');
      expect(second?.status).toBe('failed');
      expect(second?.reason).toBe('PANABOT_UNAVAILABLE');
      expect(second?.errorDetail).toContain('HTTP 503');
      expect(second?.errorDetail).toContain('Upstream gateway busy');
      expect(second?.requests?.[0]?.status).toBe('declined');
    });
  });

  it('does not abort an active org workspace run on transient organization.getMine 503, but still revokes on confirmed denial', async () => {
    await makeRuntime();
    const orgScope = await createScope('acme');
    const saved = await runtime.send(orgScope, {
      commandId: randomUUID(),
      instructions: 'Org work',
      model: 'managed/primary',
      name: 'Org Bot',
      type: 'saveBot',
    });
    const botId = saved.bots[0]!.id;

    let releaseChat!: () => void;
    const chatStarted = new Promise<void>((resolve) => {
      chatHandler = async () => {
        resolve();
        await new Promise<void>((done) => {
          releaseChat = done;
        });
        return {
          body: frame('text', 'Survived transient org blip') + frame('stop', 'stop'),
          status: 200,
        };
      };
    });

    await runtime.send(orgScope, {
      botId,
      commandId: randomUUID(),
      prompt: 'Long running org task',
      type: 'startRun',
    });
    await chatStarted;

    // Simulate transient 503 on org membership check during background tick
    orgMode = 'unavailable';
    runtime.model.invalidate();
    await runtime.tick();

    // Restore org endpoint and release the in-flight chat response
    orgMode = 'active';
    releaseChat();

    await vi.waitFor(async () => {
      const snap = await runtime.withWorkspace(orgScope, ({ repo }) => repo.snapshot());
      expect(snap.runs[0]?.status).toBe('succeeded');
      expect(snap.runs[0]?.result).toBe('Survived transient org blip');
    });

    // Now confirm real revocation still immediately closes workspace
    orgMode = 'revoked';
    runtime.model.invalidate();
    await expect(runtime.withWorkspace(orgScope, ({ repo }) => repo.snapshot())).rejects.toThrow(
      'PANABOT_SCOPE_DENIED',
    );
  });

  it('accepts provider stop_sequence/completed/function_call/outputTextTokens and captures stream error detail', async () => {
    for (const stopReason of ['stop_sequence', 'completed', 'max_output_tokens', 'eos']) {
      const stream = new Response(
        frame('text', 'Hello') + `event: stop\ndata: [DONE]\n\n` + frame('stop', stopReason),
      ).body!;
      const turn = await readModelTurn(stream, new AbortController().signal);
      expect(turn.text).toBe('Hello');
    }

    // Metered turn using outputTextTokens without totalOutputTokens
    const outputTextOnly = new Response(
      frame('text', 'Metered reply') +
        frame('usage', { outputTextTokens: 6, totalInputTokens: 10, totalTokens: 16 }),
    ).body!;
    const metered = await readModelTurn(outputTextOnly, new AbortController().signal);
    expect(metered.text).toBe('Metered reply');
    expect(metered.usage?.output).toBe(6);

    // Function call stop reason
    const fnCallStream = new Response(
      frame('tool_calls', [
        {
          function: { arguments: '{"question":"Proceed?"}', name: 'ask_user' },
          id: 'f1',
          index: 0,
          type: 'function',
        },
      ]) + frame('stop', 'function_call'),
    ).body!;
    const fnTurn = await readModelTurn(fnCallStream, new AbortController().signal, undefined, [
      'ask_user',
    ]);
    expect(fnTurn.calls).toHaveLength(1);

    // SSE error event captures real diagnostic detail on PanabotRunError
    const errStream = new Response(
      frame('error', { body: { message: 'Context window exceeded' }, type: 'ProviderBizError' }),
    ).body!;
    let caught: unknown;
    try {
      await readModelTurn(errStream, new AbortController().signal);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(PanabotRunError);
    expect((caught as PanabotRunError).message).toBe('PANABOT_REQUEST_UNCERTAIN');
    expect((caught as PanabotRunError).detail).toContain('Context window exceeded');
  });
});
