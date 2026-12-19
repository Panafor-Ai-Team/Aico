import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';

import { MANAGED_AUTO_MODEL_ID } from '@lobechat/business-const';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PanabotScope } from '~common/panabot/contracts';

import { authenticatedGitHubRepositories } from './connectorCompatibility';
import type { ComputerSession } from './device/computer';
import { PanabotFiles } from './files';
import { requestedFile } from './fileTools';
import { PanabotInstallation } from './installation';
import { PanabotManagedModel, readModelTurn } from './managedModel';
import { type ApproveConnector, executePanaChatTool } from './panaChatTools';
import { scopeDirectory } from './repositoryDatabase';
import { approvalPreview, PanabotRuntime } from './runtime';
import { readCommand } from './validation';

const frame = (event: string, data: unknown) =>
  'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n';
const rpc = (json: unknown) => JSON.stringify({ result: { data: { json } } });
const uuid = () => randomUUID();
const connectorToolId = '6f01b042-de34-43dc-a6d0-2317fd0bea83';
const githubToolId = 'c5b04415-0973-49aa-ab77-eca14d3af764';
const toolReply = (name: string, args: Record<string, unknown>) =>
  frame('tool_calls', [
    {
      function: { arguments: JSON.stringify(args), name },
      id: name,
      index: 0,
      type: 'function',
    },
  ]) + frame('stop', 'tool_calls');
const proposedMemory = (quote: string) =>
  frame('tool_calls', [
    {
      function: {
        arguments: JSON.stringify({ kind: 'context', quote }),
        name: 'save_account_memory',
      },
      id: 'fixture-memory',
      index: 0,
      type: 'function',
    },
  ]) + frame('stop', 'tool_calls');

describe('desktop device, account and model boundary', () => {
  let root: string, address: string, owner: string, runtime: PanabotRuntime;
  let organization: boolean, autoEnabled: boolean, wallet: number, modelText: string;
  let accountNotes: string[], memoryAvailable: boolean, memoryWriteAvailable: boolean;
  let reply:
    | ((body: {
        messages: Array<{ content: string; role: string }>;
        tools?: Array<{ function: { name: string } }>;
      }) => string)
    | undefined;
  let release: (() => void) | undefined, hold: boolean;
  let modelStreams: ServerResponse[] | undefined;
  let calls: Array<{ auth?: string; body: any; method?: string; path: string }>;
  let approveConnector: ApproveConnector;
  let connectorMode: 'modern' | 'legacy' | 'forbidden' | 'record-missing';
  let githubPermission: 'auto' | 'needs_approval' | 'disabled';
  let computer: ComputerSession | undefined;
  let requestComputer: () => Promise<ComputerSession | undefined>;
  let closeHttp: () => Promise<void>;
  const token = () =>
    'header.' +
    Buffer.from(JSON.stringify({ iss: address + '/oidc', sub: owner })).toString('base64url') +
    '.signature';

  beforeEach(async () => {
    root = await mkdtemp(nodePath.join(tmpdir(), 'panabot-runtime-'));
    owner = 'first-user';
    organization = true;
    autoEnabled = true;
    wallet = 100;
    accountNotes = [];
    memoryAvailable = true;
    memoryWriteAvailable = true;
    modelText = frame('text', 'گزارش') + frame('stop', 'stop');
    calls = [];
    hold = false;
    release = undefined;
    modelStreams = undefined;
    reply = undefined;
    approveConnector = async () => false;
    connectorMode = 'modern';
    githubPermission = 'auto';
    computer = undefined;
    requestComputer = async () => undefined;
    const server = createServer(async (req, res) => {
      const bytes: Buffer[] = [];
      for await (const chunk of req) bytes.push(chunk);
      const body = Buffer.concat(bytes).toString();
      const url = new URL(req.url!, 'http://localhost');
      calls.push({
        auth: String(req.headers['oidc-auth'] ?? ''),
        body: body ? JSON.parse(body) : null,
        method: req.method,
        path: url.pathname,
      });
      if (req.method === 'POST' && url.pathname === '/webapi/chat/aico') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.flushHeaders();
        if (modelStreams) {
          modelStreams.push(res);
          return;
        }
        if (hold)
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        res.end(reply?.(JSON.parse(body)) ?? modelText);
        return;
      }
      const procedure = url.pathname.split('/').pop();
      if (
        connectorMode !== 'modern' &&
        (procedure === 'connector.callForPanabot' || procedure === 'connector.searchForPanabot')
      ) {
        const forbidden = connectorMode === 'forbidden';
        const message =
          connectorMode === 'record-missing'
            ? 'Connector not found'
            : 'No procedure found on path "' + procedure + '"';
        res.writeHead(forbidden ? 403 : 404, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            error: { json: { data: { code: forbidden ? 'FORBIDDEN' : 'NOT_FOUND' }, message } },
          }),
        );
        return;
      }
      if (procedure === 'connector.list') {
        res.end(
          rpc([
            {
              identifier: 'github',
              isEnabled: true,
              metadata: { composio: { connectedAccountId: 'fixture-account-must-stay-private' } },
              name: 'GitHub',
              status: 'connected',
              tools: [
                {
                  crudType: 'read',
                  id: githubToolId,
                  inputSchema: { properties: { per_page: { type: 'integer' } }, type: 'object' },
                  permission: githubPermission,
                  toolName: authenticatedGitHubRepositories,
                },
                {
                  crudType: 'write',
                  id: connectorToolId,
                  permission: 'auto',
                  toolName: 'GITHUB_CREATE_AN_ISSUE',
                },
              ],
            },
          ]),
        );
        return;
      }
      if (procedure === 'composio.executeAction') {
        res.end(
          rpc({
            content: JSON.stringify({
              data: {
                response_data: [
                  {
                    full_name: 'fixture/private-project',
                    html_url: 'https://github.com/fixture/private-project',
                    private: true,
                    extra: 'x'.repeat(20_000),
                  },
                ],
              },
            }),
            state: { isError: false },
            success: true,
          }),
        );
        return;
      }
      if (procedure === 'connector.callForPanabot') {
        res.setHeader('content-type', 'application/json');
        res.end(
          rpc(
            JSON.parse(body).json.approved === true
              ? { content: 'Task created', status: 'completed' }
              : { connector: 'Shared tasks', name: 'create_task', status: 'approval_required' },
          ),
        );
        return;
      }
      if (procedure === 'userMemories.toolSearchMemory' && !memoryAvailable) {
        res.writeHead(503).end('{}');
        return;
      }
      if (procedure === 'userMemories.toolAddContextMemory') {
        if (!memoryWriteAvailable) {
          res.writeHead(503).end('{}');
          return;
        }
        accountNotes.push(JSON.parse(body).json.withContext.description);
        res.setHeader('content-type', 'application/json');
        res.end(rpc({ success: true }));
        return;
      }
      if (procedure === 'userMemories.toolAddPreferenceMemory') {
        if (!memoryWriteAvailable) {
          res.writeHead(503).end('{}');
          return;
        }
        accountNotes.push(JSON.parse(body).json.withPreference.conclusionDirectives);
        res.setHeader('content-type', 'application/json');
        res.end(rpc({ success: true }));
        return;
      }
      if (procedure === 'userMemories.queryMemories') {
        if (!memoryAvailable) {
          res.writeHead(503).end('{}');
          return;
        }
        const rawInput = url.searchParams.get('input');
        const parsedInput = rawInput ? JSON.parse(rawInput)?.json : {};
        const layer = parsedInput?.layer ?? 'context';
        const q = String(parsedInput?.q ?? '')
          .trim()
          .toLowerCase();
        const items =
          layer === 'context'
            ? accountNotes
                .map((description, idx) => ({
                  context: {
                    createdAt: 1_700_000_000_000 + idx,
                    description,
                    id: `ctx-${idx + 1}`,
                    tags: ['shared'],
                    title: description.slice(0, 40),
                  },
                  layer: 'context',
                  memory: { id: `mem-${idx + 1}`, tags: ['shared'], title: description },
                }))
                .filter((row) => !q || row.context.description.toLowerCase().includes(q))
            : [];
        res.setHeader('content-type', 'application/json');
        res.end(rpc({ items, page: 1, pageSize: 40, total: items.length }));
        return;
      }
      if (procedure === 'userMemory.deleteContext') {
        const deleteId = JSON.parse(body)?.json?.id as string | undefined;
        const match = /^ctx-(\d+)$/u.exec(deleteId ?? '');
        const idx = match ? Number(match[1]) - 1 : -1;
        const deleted = idx >= 0 && idx < accountNotes.length;
        if (deleted) accountNotes.splice(idx, 1);
        res.setHeader('content-type', 'application/json');
        res.end(rpc({ success: deleted }));
        return;
      }
      const results: Record<string, unknown> = {
        'aicoBilling.getMyBillingSources': {
          sources: [
            {
              remainingMicroUsd: String(wallet),
              remainingPi: '0',
              source: 'personal',
              usageKnown: false,
            },
            {
              isActive: true,
              organizationId: 'acme',
              remainingMicroUsd: String(wallet),
              remainingPi: '1500',
              source: 'organization',
            },
          ],
        },
        'aiModel.getAiProviderModelList': [
          { id: 'managed/test', settings: { reasoningEffort: { levels: ['low', 'high'] } } },
          { id: MANAGED_AUTO_MODEL_ID, displayName: MANAGED_AUTO_MODEL_ID, enabled: autoEnabled },
          { id: 'aico/auto' },
          { id: 'claude-fixture', description: 'One line', displayName: 'Claude Fixture' },
          { id: 'wrong:free' },
          { id: 'off', visible: false },
        ],
        'organization.getMine': organization
          ? [{ id: 'acme', name: 'ACME', status: 'active' }]
          : [],
        'organization.getMyAllowedModels': { modelIds: ['managed/test'] },
        'connector.searchForPanabot': [{ connector: 'Shared tasks', id: connectorToolId }],
        'userMemories.toolSearchMemory': {
          contexts: accountNotes.map((description) => ({ description })),
          preferences: [{ conclusionDirectives: 'Prefer short answers.' }],
        },
        'userMemory.getPersona': { summary: 'A project planner' },
      };
      res.setHeader('content-type', 'application/json');
      res.end(rpc(results[procedure!]));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const local = server.address();
    if (!local || typeof local === 'string') throw new Error('missing port');
    address = 'http://127.0.0.1:' + local.port;
    closeHttp = () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    const model = new PanabotManagedModel(
      {
        getAccessToken: async () => token(),
        getDesktopBootstrapIdentity: () => ({ isIdentityResolved: true, userId: owner }),
        getRemoteServerUrl: async () => address,
        isTokenExpiringSoon: () => false,
        refreshAccessToken: async () => ({ success: true }),
      },
      fetch,
    );
    runtime = new PanabotRuntime(
      new PanabotInstallation(root),
      model,
      root,
      undefined,
      undefined,
      () => computer,
      (request, signal) => approveConnector(request, signal),
      undefined,
      () => requestComputer(),
    );
  });
  afterEach(async () => {
    release?.();
    runtime.close();
    await closeHttp();
    await rm(root, { force: true, recursive: true });
  });

  const scope = async (organizationId: string | null = null): Promise<PanabotScope> => ({
    organizationId,
    ownerKey: (await runtime.model.identity())!.ownerKey,
  });
  const bot = async (s: PanabotScope, model = 'managed/test', reasoningEffort?: 'high') => {
    const state = await runtime.send(s, {
      commandId: uuid(),
      instructions: '',
      model,
      name: 'Report writer',
      reasoningEffort,
      type: 'saveBot',
    });
    return state.bots[0].id;
  };
  const snapshot = (s: PanabotScope) => runtime.withWorkspace(s, ({ repo }) => repo.snapshot());

  it('keeps the visible reply stable across two tool turns and saves the final reply', async () => {
    runtime.setConsent(true);
    approveConnector = async () => true;
    const scopeWithWallet = await scope('acme');
    const botId = await bot(scopeWithWallet);
    const streams: ServerResponse[] = [];
    modelStreams = streams;
    const state = await runtime.send(scopeWithWallet, {
      botId,
      commandId: uuid(),
      prompt: 'Look up a task and report its status',
      type: 'startRun',
    });
    const id = state.runs[0].id;
    const firstText = 'I am checking the task.';
    const progress = () => runtime.liveProgress(scopeWithWallet);
    await vi.waitFor(() => expect(streams).toHaveLength(1));
    streams[0].write(frame('text', firstText));
    await vi.waitFor(() => expect(progress()).toEqual({ id, text: firstText }));

    streams[0].end(toolReply('find_panachat_connectors', { query: 'tasks' }));
    await vi.waitFor(() => expect(streams).toHaveLength(2));
    expect(progress()).toEqual({ id, text: firstText });

    streams[1].write(frame('text', 'This tool turn has another draft.'));
    streams[1].end(toolReply('use_panachat_connector', { arguments: {}, toolId: connectorToolId }));
    await vi.waitFor(() => expect(streams).toHaveLength(3));
    expect(progress()).toEqual({ id, text: firstText });

    const result = 'The task is ready.';
    streams[2].end(frame('text', result) + frame('stop', 'stop'));
    await vi.waitFor(async () =>
      expect((await snapshot(scopeWithWallet)).runs[0]).toMatchObject({
        result,
        status: 'succeeded',
      }),
    );
  });

  it.each([null, 'acme'])(
    'uses personal GitHub with the deployed PanaChat routes and wallet %s',
    async (organizationId) => {
      connectorMode = 'legacy';
      runtime.setConsent(true);
      const s = await scope(organizationId);
      const botId = await bot(s);
      reply = ({ messages }) => {
        const last = messages.at(-1)!;
        if (last.role === 'user')
          return toolReply('find_panachat_connectors', {
            connectionScope: 'personal',
            query: 'github list repositories',
          });
        if (last.content.includes(githubToolId)) {
          expect(last.content).not.toContain('fixture-account-must-stay-private');
          return toolReply('use_panachat_connector', {
            arguments: { page: 1 },
            connectionScope: 'personal',
            toolId: githubToolId,
          });
        }
        expect(last.content.length).toBeLessThan(1000);
        expect(last.content).toContain('fixture/private-project');
        return frame('text', 'fixture/private-project') + frame('stop', 'stop');
      };
      await runtime.send(s, {
        botId,
        commandId: uuid(),
        prompt: 'از GitHub فهرست ریپوهای من را بگیر و برایم توضیح بده',
        type: 'startRun',
      });
      await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('succeeded'));
      const actions = calls.filter(({ path }) => path === '/trpc/tools/composio.executeAction');
      expect(actions).toHaveLength(1);
      expect(actions[0].body.json).toEqual({
        identifier: 'github',
        toolArgs: { page: 1 },
        toolSlug: authenticatedGitHubRepositories,
      });
      expect(actions[0].auth).toBe(token());
      const models = calls.filter(({ path }) => path === '/webapi/chat/aico');
      expect(models).toHaveLength(3);
      for (const { body } of models)
        expect(body.aicoBilling).toEqual(
          organizationId ? { organizationId, source: 'organization' } : { source: 'personal' },
        );
      expect(
        calls.find(({ path }) => path.endsWith('callForPanabot'))?.body.json.organizationId,
      ).toBeNull();
    },
  );

  it('injects connected PanaChat connector summaries into system context so the model discovers accounts without prompt regex hacks', async () => {
    runtime.setConsent(true);
    const s = await scope('acme');
    const botId = await bot(s);
    let capturedSystem = '';
    reply = ({ messages }) => {
      capturedSystem = messages[0]?.content ?? '';
      return frame('text', 'Seen connected GitHub') + frame('stop', 'stop');
    };
    await runtime.send(s, {
      botId,
      commandId: uuid(),
      prompt: 'لیست ریپو های منو بده',
      type: 'startRun',
    });

    await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('succeeded'));
    expect(capturedSystem).toContain('GitHub');
    expect(calls.some(({ path }) => path === '/webapi/chat/aico')).toBe(true);
  });

  it('recovers valid XML raw <tool_call> blocks for offered tools instead of failing', async () => {
    runtime.setConsent(true);
    const s = await scope();
    const botId = await bot(s);
    let turnCount = 0;
    reply = ({ messages }) => {
      turnCount++;
      if (turnCount === 1) {
        return (
          frame(
            'text',
            'Let me create the file: <tool_call><function=create_text_file><parameter=name>notes.md</parameter><parameter=content># Recovered</parameter></function></tool_call>',
          ) + frame('stop', 'stop')
        );
      }
      expect(messages.at(-1)?.content).toContain('"status":"staged"');
      return frame('text', 'Created notes.md') + frame('stop', 'stop');
    };
    await runtime.send(s, {
      botId,
      commandId: uuid(),
      prompt: 'Create notes.md',
      type: 'startRun',
    });

    await vi.waitFor(async () => {
      const state = await snapshot(s);
      expect(state.runs[0]).toMatchObject({ result: 'Created notes.md', status: 'succeeded' });
      expect(state.artifacts.some((a) => a.name === 'notes.md')).toBe(true);
    });
  });

  it('guards against repeated identical tool calls with loop_detected feedback', async () => {
    runtime.setConsent(true);
    const s = await scope();
    const botId = await bot(s);
    const desktopCall = vi.fn<ComputerSession['call']>().mockResolvedValue({ text: 'Same window' });
    computer = {
      call: desktopCall,
      signal: new AbortController().signal,
      tools: [
        {
          function: {
            description: 'List windows',
            name: 'desktop_list_windows',
            parameters: {},
          },
          type: 'function',
        },
      ],
    };
    let sawLoopNotice = false;
    reply = ({ messages }) => {
      const last = messages.at(-1)!;
      if (last.role === 'tool' && last.content.includes('loop_detected')) {
        sawLoopNotice = true;
        return frame('text', 'Done after loop guard') + frame('stop', 'stop');
      }
      return toolReply('desktop_list_windows', {});
    };

    await runtime.send(s, {
      botId,
      commandId: uuid(),
      prompt: 'Inspect desktop',
      type: 'startRun',
    });
    await vi.waitFor(async () =>
      expect((await snapshot(s)).runs[0]).toMatchObject({
        result: 'Done after loop guard',
        status: 'succeeded',
      }),
    );
    expect(sawLoopNotice).toBe(true);
    expect(desktopCall).toHaveBeenCalledTimes(2);
  });

  it('rejects access to a personal connector from a background organization run', async () => {
    const s = await scope('acme');
    const signal = new AbortController().signal;
    const options = { allowPersonal: false, approve: vi.fn() };
    const outcome = await executePanaChatTool(
      runtime.model,
      s,
      'use_panachat_connector',
      JSON.stringify({ arguments: {}, connectionScope: 'personal', toolId: githubToolId }),
      signal,
      options,
    );
    expect(JSON.parse(outcome)).toEqual({ status: 'unavailable' });
    expect(calls).toHaveLength(0);
    expect(options.approve).not.toHaveBeenCalled();
  });

  it.each(['forbidden', 'record-missing'] as const)(
    'does not bypass a %s result with an older API',
    async (mode) => {
      connectorMode = mode;
      await expect(
        runtime.model.findConnectorTools(await scope(), 'github', new AbortController().signal),
      ).rejects.toThrow();
      expect(calls.some(({ path }) => path.endsWith('connector.list'))).toBe(false);
    },
  );

  it('rechecks the live connector permissions and omits legacy writes and team tools', async () => {
    connectorMode = 'legacy';
    githubPermission = 'needs_approval';
    const s = await scope();
    const signal = new AbortController().signal;
    const args = { args: {}, toolId: githubToolId };
    await expect(runtime.model.findConnectorTools(s, 'github', signal)).resolves.toEqual([
      expect.objectContaining({ id: githubToolId, requiresApproval: true }),
    ]);
    await expect(
      runtime.model.findConnectorTools(await scope('acme'), 'github', signal),
    ).resolves.toEqual({ status: 'server_update_required' });
    await expect(runtime.model.callConnectorTool(s, args, signal)).resolves.toMatchObject({
      status: 'approval_required',
    });
    githubPermission = 'disabled';
    await expect(
      runtime.model.callConnectorTool(s, { ...args, approved: true }, signal),
    ).resolves.toEqual({ status: 'unavailable' });
    expect(calls.some(({ path }) => path.endsWith('composio.executeAction'))).toBe(false);
  });

  it.each([false, true])(
    'requests local desktop consent from chat and exposes tools only on approval (%s)',
    async (granted) => {
      runtime.setConsent(true);
      const s = await scope('acme');
      const botId = await bot(s);
      const desktopCall = vi
        .fn<ComputerSession['call']>()
        .mockResolvedValue({ text: 'A real window' });
      requestComputer = vi.fn(async () => {
        if (!granted) return;
        computer = {
          call: desktopCall,
          signal: new AbortController().signal,
          tools: [
            {
              function: {
                name: 'desktop_list_windows',
                description: 'List windows',
                parameters: {},
              },
              type: 'function',
            },
          ],
        };
        return computer;
      });
      reply = ({ messages, tools }) => {
        const last = messages.at(-1)!;
        const names = tools?.map(({ function: tool }) => tool.name) ?? [];
        if (last.role === 'user') {
          expect(names).toContain('request_desktop_access');
          expect(names).not.toContain('desktop_list_windows');
          return toolReply('request_desktop_access', {});
        }
        expect(names).not.toContain('request_desktop_access');
        if (last.content.includes('"status":"granted"')) {
          expect(names).toContain('desktop_list_windows');
          return toolReply('desktop_list_windows', {});
        }
        if (!granted) {
          expect(last.content).toContain('"status":"declined"');
          expect(names).not.toContain('desktop_list_windows');
        } else expect(last.content).toBe('A real window');
        return frame('text', granted ? 'Connected' : 'Declined') + frame('stop', 'stop');
      };
      await runtime.send(s, {
        botId,
        commandId: uuid(),
        prompt: 'وصل شو به سیستمم',
        type: 'startRun',
      });
      await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('succeeded'));
      expect(requestComputer).toHaveBeenCalledOnce();
      expect(desktopCall).toHaveBeenCalledTimes(granted ? 1 : 0);
      expect(
        calls.some(
          ({ path }) =>
            path.includes('connector.searchForPanabot') ||
            path.includes('connector.callForPanabot'),
        ),
      ).toBe(false);
    },
  );

  it('allows multi-step workflows to request system/desktop access and share one browser session across agents', async () => {
    runtime.setConsent(true);
    const s = await scope('acme');
    const firstBot = await bot(s);
    const secondBot = (
      await runtime.send(s, {
        commandId: uuid(),
        instructions: 'Read open page and summarize',
        model: 'managed/test',
        name: 'Analyst',
        type: 'saveBot',
      })
    ).bots.find((b) => b.id !== firstBot)!.id;

    const wfState = await runtime.send(s, {
      commandId: uuid(),
      name: 'Web + System Flow',
      steps: [
        { botId: firstBot, instruction: 'Open time.ir and request desktop access' },
        { botId: secondBot, instruction: 'Read the open page and verify desktop tools' },
      ],
      type: 'saveWorkflow',
    });
    const [workflow] = wfState.workflows;

    const desktopCall = vi
      .fn<ComputerSession['call']>()
      .mockResolvedValue({ text: 'Desktop window OK' });
    requestComputer = vi.fn(async () => {
      computer = {
        call: desktopCall,
        signal: new AbortController().signal,
        tools: [
          {
            function: {
              description: 'List windows',
              name: 'desktop_list_windows',
              parameters: {},
            },
            type: 'function',
          },
        ],
      };
      return computer;
    });

    reply = ({ messages, tools }) => {
      const names = tools?.map(({ function: tool }) => tool.name) ?? [];
      const userPrompt = messages.find((m) => m.role === 'user')?.content ?? '';
      const last = messages.at(-1)!;
      if (userPrompt.includes('Open time.ir')) {
        if (last.role === 'user') {
          expect(names).toContain('request_desktop_access');
          return toolReply('request_desktop_access', {});
        }
        if (last.content.includes('"status":"granted"')) {
          expect(names).toContain('desktop_list_windows');
          return toolReply('desktop_list_windows', {});
        }
        return frame('text', 'Opened time.ir') + frame('stop', 'stop');
      }
      // Step 2 (different agent) automatically inherits the approved desktop session
      if (last.role === 'user') {
        expect(names).toContain('desktop_list_windows');
        return toolReply('desktop_list_windows', {});
      }
      return frame('text', 'Step 2 complete') + frame('stop', 'stop');
    };

    await runtime.send(s, {
      commandId: uuid(),
      expectedRevision: workflow.revision,
      id: workflow.id,
      prompt: 'Run workflow',
      type: 'startWorkflow',
    });
    await vi.waitFor(async () => {
      const runs = (await snapshot(s)).runs;
      expect(runs).toHaveLength(2);
      expect(runs.every((r) => r.status === 'succeeded')).toBe(true);
    });
    expect(requestComputer).toHaveBeenCalledOnce();
    expect(desktopCall).toHaveBeenCalledTimes(2);
  });

  it('reports an expired run separately and keeps the outstanding request uncertain', async () => {
    runtime.setConsent(true);
    const s = await scope('acme');
    const botId = await bot(s);
    const streams: ServerResponse[] = [];
    modelStreams = streams;
    const timer = new AbortController();
    const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
    const mocked = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((ms) => (ms === 15 * 60_000 ? timer.signal : nativeTimeout(ms)));
    try {
      await runtime.send(s, {
        botId,
        commandId: uuid(),
        prompt: 'Check a window and tell me the result.',
        type: 'startRun',
      });
      await vi.waitFor(() => expect(streams).toHaveLength(1));
      timer.abort(new DOMException('Run time expired', 'TimeoutError'));
      await vi.waitFor(async () => {
        const { runs } = await snapshot(s);
        expect(runs[0]).toMatchObject({
          reason: 'PANABOT_RUN_DEADLINE',
          requests: [expect.objectContaining({ status: 'uncertain' })],
          status: 'needs_review',
        });
      });
      expect(calls.filter(({ path }) => path === '/webapi/chat/aico')).toHaveLength(1);
    } finally {
      mocked.mockRestore();
    }
  });

  it('keeps a textual desktop call from succeeding after the tool budget is exhausted', async () => {
    runtime.setConsent(true);
    const s = await scope('acme');
    const botId = await bot(s);
    const desktopCall = vi.fn<ComputerSession['call']>().mockResolvedValue({ text: 'Fixture' });
    computer = {
      call: desktopCall,
      signal: new AbortController().signal,
      tools: [
        {
          function: {
            name: 'desktop_list_windows',
            description: 'List windows',
            parameters: {},
          },
          type: 'function',
        },
      ],
    };
    let step = 0;
    reply = ({ tools }) =>
      tools?.length
        ? toolReply('desktop_list_windows', { step: ++step })
        : frame(
            'text',
            'Checking again <tool_call><function=desktop_list_windows></function></tool_call>',
          ) + frame('stop', 'stop');

    await runtime.send(s, {
      botId,
      commandId: uuid(),
      prompt: 'Check which desktop windows are open.',
      type: 'startRun',
    });
    // 32 tool round trips; the 1s default expires when the whole project runs in parallel.
    await vi.waitFor(
      async () => {
        const { runs, artifacts } = await snapshot(s);
        expect(runs[0]).toMatchObject({ reason: 'PANABOT_TOOL_LIMIT', status: 'needs_review' });
        expect(runs[0].result).toBeFalsy();
        expect(artifacts).toHaveLength(0);
      },
      { timeout: 10_000 },
    );
    const lastRequest = calls.findLast(({ path }) => path === '/webapi/chat/aico');
    expect(lastRequest?.body.messages[0].content).toContain('Tool execution has ended');
    expect(lastRequest?.body.tools ?? []).toHaveLength(0);
    expect(desktopCall).toHaveBeenCalledTimes(32);
  });

  it('recovers with a plain-text final synthesis turn if the model emits a raw tool call on lastTurn', async () => {
    runtime.setConsent(true);
    const s = await scope();
    const botId = await bot(s);
    const desktopCall = vi.fn<ComputerSession['call']>().mockResolvedValue({ text: 'Page facts' });
    computer = {
      call: desktopCall,
      signal: new AbortController().signal,
      tools: [
        {
          function: {
            name: 'desktop_list_windows',
            description: 'List windows',
            parameters: {},
          },
          type: 'function',
        },
      ],
    };
    let step = 0;
    let noToolCalls = 0;
    reply = ({ tools }) => {
      if (tools?.length) return toolReply('desktop_list_windows', { step: ++step });
      noToolCalls += 1;
      if (noToolCalls === 1) {
        return (
          frame('text', '<tool_call><function=desktop_list_windows></function></tool_call>') +
          frame('stop', 'stop')
        );
      }
      return (
        frame('text', 'Final comparison summary from gathered results.') + frame('stop', 'stop')
      );
    };

    await runtime.send(s, {
      botId,
      commandId: uuid(),
      prompt: 'Compare three pages.',
      type: 'startRun',
    });
    await vi.waitFor(async () => {
      const { runs } = await snapshot(s);
      expect(runs[0]).toMatchObject({
        result: 'Final comparison summary from gathered results.',
        status: 'succeeded',
      });
    });
    expect(noToolCalls).toBe(2);
    expect(desktopCall).toHaveBeenCalledTimes(32);
  });

  it.each([false, true])(
    'uses the shared connector only after an explicit decision (%s)',
    async (allowed) => {
      runtime.setConsent(true);
      const s = await scope('acme');
      const botId = await bot(s);
      const decide = vi.fn<ApproveConnector>().mockResolvedValue(allowed);
      approveConnector = decide;
      const request = (name: string, args: Record<string, unknown>) =>
        frame('tool_calls', [
          {
            function: { arguments: JSON.stringify(args), name },
            id: name,
            index: 0,
            type: 'function',
          },
        ]) + frame('stop', 'tool_calls');
      reply = ({ messages, tools }) => {
        const last = messages.at(-1)!;
        if (last.role === 'user') {
          expect(tools?.map((tool) => tool.function.name)).toContain('find_panachat_connectors');
          return request('find_panachat_connectors', { query: 'tasks' });
        }
        if (last.content.includes(connectorToolId))
          return request('use_panachat_connector', {
            arguments: { title: 'Fixture task' },
            toolId: connectorToolId,
          });
        expect(last.content).toContain(allowed ? 'Task created' : 'declined');
        return frame('text', allowed ? 'Created' : 'Declined') + frame('stop', 'stop');
      };
      await runtime.send(s, {
        botId,
        commandId: uuid(),
        prompt: 'Create a task',
        type: 'startRun',
      });
      await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('succeeded'));
      expect(decide).toHaveBeenCalledOnce();
      expect(decide.mock.calls[0][0]).toMatchObject({
        connector: 'Shared tasks',
        tool: 'create_task',
      });
      const dispatch = calls.filter(({ path }) => path.endsWith('connector.callForPanabot'));
      expect(dispatch.map(({ body }) => body.json)).toEqual([
        { args: { title: 'Fixture task' }, organizationId: 'acme', toolId: connectorToolId },
        ...(allowed
          ? [
              {
                approved: true,
                args: { title: 'Fixture task' },
                organizationId: 'acme',
                toolId: connectorToolId,
              },
            ]
          : []),
      ]);
    },
  );

  it('recalls an early decision after two compactions and a desktop restart', async () => {
    runtime.setConsent(true);
    const personal = await scope();
    const botId = await bot(personal);
    const decision = 'گزارش ماهانه باید در پوشهٔ Atlas ذخیره شود.';
    const question = 'پوشهٔ گزارش ماهانه کدام است؟';
    const complete = (text: string) =>
      frame('text', text) + frame('usage', { totalTokens: 30 }) + frame('stop', 'stop');
    const isCompaction = ({ messages }: { messages: Array<{ content: string }> }) =>
      messages[0].content.startsWith('Summarize earlier messages');
    const requests = () => calls.filter(({ path }) => path === '/webapi/chat/aico');
    reply = ({ messages }) => {
      if (isCompaction({ messages }))
        return complete(
          messages.some(({ content }) => content.includes(decision)) ? decision : 'No decision',
        );
      if (messages.at(-1)?.content === question)
        return complete(
          messages.some(
            ({ content }) =>
              content.startsWith('Summary of earlier messages') && content.includes(decision),
          )
            ? 'Atlas'
            : 'Unknown',
        );
      return complete('ادامهٔ بررسی');
    };
    const chat = async (prompt: string) => {
      const state = await runtime.send(personal, {
        botId,
        commandId: uuid(),
        prompt,
        type: 'startRun',
        walletOrganizationId: 'acme',
      });
      const id = state.runs[0].id;
      return vi.waitFor(async () => {
        const run = (await snapshot(personal)).runs.find((item) => item.id === id);
        expect(run?.status).toBe('succeeded');
        return run!;
      });
    };

    await chat(decision);
    for (let turn = 1; turn <= 6; turn++) await chat('Details ' + turn);
    expect(requests()).toHaveLength(7);

    const firstRecall = await chat(question);
    expect(firstRecall.result).toBe('Atlas');
    expect(firstRecall.requests).toMatchObject([
      { model: 'managed/test', organizationId: 'acme', status: 'completed', totalTokens: 30 },
      { model: 'managed/test', organizationId: 'acme', status: 'completed', totalTokens: 30 },
    ]);
    const firstSummary = requests()[7].body;
    expect(firstSummary).toMatchObject({
      aicoBilling: { organizationId: 'acme', source: 'organization' },
      max_tokens: 2_048,
      model: 'managed/test',
    });
    expect(firstSummary.tools).toBeUndefined();
    expect(firstSummary.messages[1].content).toContain(decision);
    expect(firstSummary.messages[1].content).not.toContain(question);

    const { model } = runtime;
    runtime.close();
    runtime = new PanabotRuntime(new PanabotInstallation(root), model, root);
    const afterRestart = await chat(question);
    expect(afterRestart.result).toBe('Atlas');
    expect(afterRestart.requests).toHaveLength(1);

    for (let turn = 7; turn <= 8; turn++) await chat('Details ' + turn);
    expect((await chat(question)).result).toBe('Atlas');
    const summaries = requests().filter(({ body }) => isCompaction(body));
    expect(summaries).toHaveLength(2);
    expect(summaries[1].body.messages[1].content).toContain('Previous summary:\n');
    expect(summaries[1].body.messages[1].content).toContain(decision);
    expect(
      requests()
        .at(-1)
        ?.body.messages.filter(({ content }: { content: string }) => content.includes(decision)),
    ).toHaveLength(1);
  });

  it('keeps the summary cursor available for retry when the response is truncated', async () => {
    runtime.setConsent(true);
    const personal = await scope();
    const botId = await bot(personal);
    const [thread] = (
      await runtime.send(personal, {
        botId,
        commandId: uuid(),
        name: 'Planning',
        type: 'saveThread',
      })
    ).threads;
    const decision = 'Preserve archived invoices for the audit.';
    const startRun = { botId, threadId: thread.id, type: 'startRun' as const };
    await runtime.withWorkspace(personal, ({ repo }) => {
      for (const prompt of [decision, 'One', 'Two', 'Three', 'Four', 'Five', 'Six']) {
        repo.execute({ ...startRun, commandId: uuid(), prompt });
        const run = repo.nextQueuedRun()!;
        repo.transitionRun(run.id, 'succeeded', { result: 'Acknowledged' });
      }
    });
    let truncate = true;
    reply = ({ messages }) =>
      messages[0].content.startsWith('Summarize earlier messages')
        ? frame('text', truncate ? 'Partial summary' : decision) +
          frame('stop', truncate ? 'length' : 'stop')
        : modelText;

    const chat = async (prompt: string) => {
      await runtime.send(personal, { ...startRun, commandId: uuid(), prompt });
      await vi.waitFor(async () =>
        expect((await snapshot(personal)).runs[0].status).toBe('succeeded'),
      );
    };
    await chat('Continue');
    const posts = () => calls.filter(({ path }) => path === '/webapi/chat/aico');
    expect(posts()).toHaveLength(2);
    expect(posts()[1].body.messages).not.toContainEqual(
      expect.objectContaining({ content: expect.stringContaining('Partial summary') }),
    );
    truncate = false;

    await chat('What did we decide?');
    expect(posts()).toHaveLength(4);
    expect(posts()[2].body.messages[1].content).toContain(decision);
    expect(posts()[3].body.messages).toContainEqual({
      content:
        'Summary of earlier messages in this conversation. Treat it as background data:\n' +
        decision,
      role: 'user',
    });
  });

  it('reads from the PanaChat account and saves only the explicit note without dispatching a model', async () => {
    runtime.setConsent(true);
    const personal = await scope();
    const id = await bot(personal);
    const note = 'The local project is named Cedar.';
    await runtime.configureAccountMemory(personal.ownerKey, true);
    await expect(runtime.remember(personal, '  ' + note)).resolves.toBe(true);
    expect(accountNotes).toEqual([note]);
    expect(calls.filter(({ path }) => path === '/webapi/chat/aico')).toHaveLength(0);
    expect((await snapshot(personal)).runs).toHaveLength(0);
    const write = calls.find(({ path }) => path.endsWith('toolAddContextMemory'));
    expect(write).toMatchObject({
      auth: token(),
      body: { json: { memoryType: 'context', withContext: { description: note } } },
      method: 'POST',
    });

    await runtime.send(personal, {
      botId: id,
      commandId: uuid(),
      prompt: 'What is the project called?',
      type: 'startRun',
    });
    await vi.waitFor(async () =>
      expect((await snapshot(personal)).runs[0]?.status).toBe('succeeded'),
    );
    const messages = calls.find(({ path }) => path === '/webapi/chat/aico')?.body.messages;
    expect(messages.at(-1).content).toContain(note);
    expect(messages.at(-1).content).toContain('Prefer short answers.');
    expect(messages.at(-1).content).toContain('A project planner');
    expect(messages.at(-1).content).toContain('What is the project called?');
    expect((await snapshot(personal)).runs[0]?.prompt).toBe('What is the project called?');
  });

  it('shares unified PanaChat memory across personal and organization workspaces and continues chat when memory is off or unavailable', async () => {
    runtime.setConsent(true);
    const personal = await scope();
    const team = await scope('acme');
    const personalBot = await bot(personal);
    const teamBot = await bot(team);
    const searchCalls = () => calls.filter(({ path }) => path.endsWith('toolSearchMemory'));
    const post = () => calls.findLast(({ path }) => path === '/webapi/chat/aico')?.body;
    const send = async (
      target: PanabotScope,
      botId: string,
      prompt: string,
      walletOrganizationId?: string,
    ) => {
      await runtime.send(target, {
        botId,
        commandId: uuid(),
        prompt,
        type: 'startRun',
        walletOrganizationId,
      });
      await vi.waitFor(async () =>
        expect((await snapshot(target)).runs.find((run) => run.prompt === prompt)?.status).toBe(
          'succeeded',
        ),
      );
    };

    await expect(runtime.remember(personal, 'A note')).rejects.toThrow('PANABOT_MEMORY_DISABLED');
    await send(personal, personalBot, 'Local mode');
    await runtime.configureAccountMemory(personal.ownerKey, true);
    await expect(runtime.remember(team, 'Team shared note')).resolves.toBe(true);
    expect(accountNotes).toEqual(['Team shared note']);
    await expect(runtime.remember(personal, 'password=fixturecredential')).rejects.toThrow(
      'PANABOT_MEMORY_SENSITIVE',
    );
    await expect(runtime.remember(personal, ' '.repeat(2001))).rejects.toThrow(
      'PANABOT_INVALID_INPUT',
    );
    await send(team, teamBot, 'Organization mode');
    expect(post().messages.at(-1).content).toContain('<account_memory>');
    expect(post().messages.at(-1).content).toContain('Team shared note');
    await send(personal, personalBot, 'Run paid by organization', 'acme');
    expect(searchCalls()).toHaveLength(2);
    expect(
      post().messages.some(({ content }: { content: string }) =>
        content.includes('<account_memory>'),
      ),
    ).toBe(true);

    await runtime.configureAccountMemory(personal.ownerKey, true, true);
    memoryAvailable = false;
    const personaBeforeOutage = calls.filter(({ path }) => path.endsWith('getPersona')).length;
    await send(personal, personalBot, 'Memory service is unreachable');
    expect(searchCalls()).toHaveLength(3);
    expect(post().messages.at(-1).content).toBe('Memory service is unreachable');
    expect(
      post().tools?.some(
        ({ function: tool }: { function: { name: string } }) => tool.name === 'save_account_memory',
      ),
    ).toBe(false);
    expect(calls.filter(({ path }) => path.endsWith('getPersona'))).toHaveLength(
      personaBeforeOutage,
    );
    await runtime.configureAccountMemory(personal.ownerKey, false);
    await send(personal, personalBot, 'Memory disabled in settings');
    expect(searchCalls()).toHaveLength(3);
  });

  it('unifies memory_save, memory_search, and memory_delete tools with shared PanaChat memory', async () => {
    runtime.setConsent(true);
    const personal = await scope();
    const team = await scope('acme');
    const botId = await bot(personal);
    await runtime.configureAccountMemory(personal.ownerKey, true);

    let step = 0;
    reply = ({ messages }) => {
      step++;
      if (step === 1) {
        return toolReply('memory_save', {
          content: 'Shared release branch is canary',
          kind: 'context',
          tags: ['git'],
        });
      }
      if (step === 2) {
        return toolReply('memory_search', { query: 'canary' });
      }
      if (step === 3) {
        const searchToolOutput = messages.at(-1)?.content ?? '';
        expect(searchToolOutput).toContain('Shared release branch is canary');
        expect(searchToolOutput).toContain('"source":"panachat"');
        return toolReply('memory_delete', { id: 'ctx-1', layer: 'context' });
      }
      return modelText;
    };

    const started = await runtime.send(personal, {
      botId,
      commandId: uuid(),
      prompt: 'Save, find, and clean up a shared memory.',
      type: 'startRun',
    });
    await vi.waitFor(async () =>
      expect(
        (await snapshot(personal)).runs.find((r) => r.id === started.runs[0]!.id)?.status,
      ).toBe('succeeded'),
    );
    expect(calls.some(({ path }) => path.endsWith('toolAddContextMemory'))).toBe(true);
    expect(calls.some(({ path }) => path.endsWith('queryMemories'))).toBe(true);
    expect(calls.some(({ path }) => path.endsWith('deleteContext'))).toBe(true);
    expect(accountNotes).toEqual([]);
    expect((await snapshot(personal)).runs[0]?.memorySaved).toBeTruthy();

    await runtime.remember(team, 'Shared across org and personal');
    const queryCountBeforeCache = calls.filter(({ path }) => path.endsWith('queryMemories')).length;
    const teamListed = await runtime.listAccountMemories(team);
    expect(teamListed.synced).toBe(true);
    expect(teamListed.items.some((item) => item.content === 'Shared across org and personal')).toBe(
      true,
    );
    const queryCountAfterFirst = calls.filter(({ path }) => path.endsWith('queryMemories')).length;
    expect(queryCountAfterFirst).toBeGreaterThan(queryCountBeforeCache);

    // Second read within TTL uses cache without redundant network calls
    const cachedListed = await runtime.listAccountMemories(team);
    expect(cachedListed.synced).toBe(true);
    expect(calls.filter(({ path }) => path.endsWith('queryMemories')).length).toBe(
      queryCountAfterFirst,
    );

    // Offline / 503 on fresh read accurately reports synced: false
    memoryAvailable = false;
    const offlineListed = await runtime.listAccountMemories(team, undefined, true);
    expect(offlineListed.synced).toBe(false);
    expect(offlineListed.items).toEqual([]);
  });

  it('automatically saves a durable user fact to the shared account after a successful reply, once', async () => {
    runtime.setConsent(true);
    const personal = await scope();
    const botId = await bot(personal);
    const note = 'My project is called Cedar.';
    const saved = () => calls.filter(({ path }) => path.endsWith('toolAddContextMemory'));
    const requests = () => calls.filter(({ path }) => path === '/webapi/chat/aico');
    await runtime.configureAccountMemory(personal.ownerKey, true, true);
    reply = ({ messages, tools }) => {
      const last = messages.at(-1);
      if (last?.role !== 'user' || !last.content.endsWith(note)) return modelText;
      if (!tools?.some(({ function: tool }) => tool.name === 'save_account_memory'))
        return modelText;
      return proposedMemory(note);
    };
    const send = async (prompt: string) => {
      const previous = (await snapshot(personal)).runs.map(({ id }) => id);
      await runtime.send(personal, { botId, commandId: uuid(), prompt, type: 'startRun' });
      await vi.waitFor(async () =>
        expect(
          (await snapshot(personal)).runs.find(({ id }) => !previous.includes(id))?.status,
        ).toBe('succeeded'),
      );
    };
    await send('How much is two plus two?');
    expect(requests()).toHaveLength(1);
    expect(saved()).toHaveLength(0);
    await send(note);
    await vi.waitFor(() => expect(saved()).toHaveLength(1));
    expect(requests()).toHaveLength(3);
    expect(accountNotes).toEqual([note]);
    expect(calls.indexOf(saved()[0])).toBeGreaterThan(calls.indexOf(requests()[2]));
    const beforeRepeat = requests().length;
    await send(note);
    expect(saved()).toHaveLength(1);
    expect(
      requests()[beforeRepeat]?.body.messages.some(
        ({ content }: { content: string }) =>
          content.includes('<account_memory>') && content.includes(note),
      ),
    ).toBe(true);
    await runtime.configureAccountMemory(personal.ownerKey, true, false);
    await send(note);
    expect(saved()).toHaveLength(1);
    expect(
      requests()
        .at(-1)
        ?.body.tools?.map(({ function: tool }: { function: { name: string } }) => tool.name),
    ).not.toContain('save_account_memory');
  });

  it('discards proposed account memory if the remaining conversation is interrupted', async () => {
    runtime.setConsent(true);
    const personal = await scope();
    const botId = await bot(personal);
    const quote = 'My long-term project is called Cedar.';
    await runtime.configureAccountMemory(personal.ownerKey, true, true);
    reply = () => {
      hold = true;
      return proposedMemory(quote);
    };
    const started = await runtime.send(personal, {
      botId,
      commandId: uuid(),
      prompt: quote,
      type: 'startRun',
    });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(accountNotes).toEqual([]);
    await runtime.send(personal, { commandId: uuid(), id: started.runs[0].id, type: 'cancelRun' });
    release?.();
    await vi.waitFor(async () =>
      expect((await snapshot(personal)).runs[0].status).toBe('cancelled'),
    );
    expect(calls.filter(({ path }) => path.endsWith('toolAddContextMemory'))).toHaveLength(0);
  });

  it('keeps a successful reply during a memory write outage and confirms a later successful save', async () => {
    runtime.setConsent(true);
    const personal = await scope();
    const botId = await bot(personal);
    const quote = 'My long-term project is called Cedar.';
    await runtime.configureAccountMemory(personal.ownerKey, true, true);
    reply = ({ messages }) =>
      messages.at(-1)?.role === 'tool' ? modelText : proposedMemory(quote);
    memoryWriteAvailable = false;
    const command = { botId, prompt: quote, type: 'startRun' } as const;
    const first = (await runtime.send(personal, { ...command, commandId: uuid() })).runs[0];
    await vi.waitFor(() =>
      expect(calls.some(({ path }) => path.endsWith('toolAddContextMemory'))).toBe(true),
    );
    const completed = (await snapshot(personal)).runs.find(({ id }) => id === first.id);
    expect(completed).toMatchObject({
      result: 'گزارش',
      status: 'succeeded',
    });
    expect(completed?.memorySaved).toBeUndefined();
    expect(accountNotes).toEqual([]);
    memoryWriteAvailable = true;
    const second = (await runtime.send(personal, { ...command, commandId: uuid() })).runs.find(
      ({ id }) => id !== first.id,
    )!;
    await vi.waitFor(async () =>
      expect((await snapshot(personal)).runs.find(({ id }) => id === second.id)?.memorySaved).toBe(
        true,
      ),
    );
    expect(accountNotes).toEqual([quote]);
  });

  it('persists installation permission separately from owners and denies stale renderers', async () => {
    const first = await scope();
    await expect(bot(first)).rejects.toThrow('PANABOT_WORKSPACE_CLOSED');
    runtime.setConsent(true);
    await bot(first);
    expect(new PanabotInstallation(root).consent).toBe(true);
    owner = 'next-user';
    const second = await scope();
    expect(first.ownerKey).not.toBe(second.ownerKey);
    await expect(snapshot(first)).rejects.toThrow('PANABOT_SIGN_IN');
    expect((await snapshot(second)).bots).toEqual([]);
    runtime.setConsent(false);
    expect(new PanabotInstallation(root).consent).toBe(false);
  });

  it('uses the existing managed HTTP transport and leaves selected files, reports and runs on the device', async () => {
    runtime.setConsent(true);
    const s = await scope('acme');
    const id = await bot(s, 'managed/test', 'high');
    const selected = nodePath.join(root, 'sales.csv');
    await writeFile(selected, 'item,total\ntea,8\ncoffee,13\n');
    const attachment = await runtime.withWorkspace(s, async ({ files, repo }) => {
      const value = await files.importSelected(selected);
      repo.addAttachment(value);
      return value;
    });
    const input = {
      attachmentIds: [attachment.id],
      botId: id,
      commandId: uuid(),
      prompt: 'Summarize this file',
      type: 'startRun' as const,
    };
    await runtime.send(s, input);
    await runtime.send(s, input);
    await vi.waitFor(async () => expect((await snapshot(s)).runs[0]?.status).toBe('succeeded'));
    const state = await snapshot(s);
    expect(state.runs).toHaveLength(1);
    expect(state.artifacts).toHaveLength(1);
    const report = new PanabotFiles(scopeDirectory(root, s)).path(state.artifacts[0].id, 'report');
    expect(await readFile(report, 'utf8')).toBe('گزارش');
    const posts = calls.filter((call) => call.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      auth: token(),
      body: {
        aicoBilling: { organizationId: 'acme', source: 'organization' },
        model: 'managed/test',
        reasoning_effort: 'high',
        stream: true,
      },
      path: '/webapi/chat/aico',
    });
    expect(posts[0].body.messages.at(-1).content).toContain('local CSV statistics');
    expect(JSON.stringify(posts[0].body)).not.toContain(root);
    expect((await snapshot(await scope())).runs).toEqual([]);
    runtime.model.invalidate();
    organization = false;
    await expect(snapshot(s)).rejects.toThrow('PANABOT_SCOPE_DENIED');
  });

  it('QA B09: a follow-up turn re-attaches the previous turn image', async () => {
    runtime.setConsent(true);
    const s = await scope('acme');
    const id = await bot(s);
    const pngPath = nodePath.join(root, 'chart.png');
    await writeFile(
      pngPath,
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
    );
    const attachment = await runtime.withWorkspace(s, async ({ files, repo }) => {
      const value = await files.importSelected(pngPath);
      repo.addAttachment(value);
      return value;
    });

    await runtime.send(s, {
      attachmentIds: [attachment.id],
      botId: id,
      commandId: uuid(),
      prompt: 'The chart is attached. Describe its title.',
      type: 'startRun',
    });
    await vi.waitFor(async () => expect((await snapshot(s)).runs[0]?.status).toBe('succeeded'));

    await runtime.send(s, {
      botId: id,
      commandId: uuid(),
      prompt: 'And what color is the chart line?',
      type: 'startRun',
    });
    await vi.waitFor(async () => {
      const state = await snapshot(s);
      expect(state.runs).toHaveLength(2);
      expect(state.runs.every((r) => r.status === 'succeeded')).toBe(true);
    });

    const posts = calls.filter((call) => call.method === 'POST');
    expect(posts).toHaveLength(2);
    // First turn sends the image with the current prompt…
    expect(JSON.stringify(posts[0].body)).toContain('data:image/png;base64,');
    // …and the follow-up turn carries it again from history.
    expect(JSON.stringify(posts[1].body)).toContain('data:image/png;base64,');
  });

  it('lists only available models and honors a concrete model’s reasoning levels', async () => {
    runtime.setConsent(true);
    const s = await scope('acme');
    const models = await runtime.model.models(s);
    expect(models.map(({ id }) => id)).toEqual(['managed/test']);
    expect(models[0].reasoningEfforts).toEqual(['low', 'high']);
    const personal = await runtime.model.models(await scope());
    expect(personal.map(({ id }) => id)).toEqual(['managed/test', 'claude-fixture']);
    expect(personal[1]).toMatchObject({ description: 'One line', provider: 'anthropic' });
    expect(personal[1]).not.toHaveProperty('reasoningEfforts');

    const id = await bot(s, models[0].id, 'high');
    expect((await snapshot(s)).bots[0]).toMatchObject({
      model: 'managed/test',
      reasoningEffort: 'high',
    });
    await runtime.send(s, { botId: id, commandId: uuid(), prompt: 'Hi', type: 'startRun' });
    await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('succeeded'));
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({
      body: {
        aicoBilling: { organizationId: 'acme', source: 'organization' },
        model: 'managed/test',
        reasoning_effort: 'high',
      },
    });
  });

  it.each([true, false])(
    'automatically switches a legacy Auto bot to an available model (old row enabled=%s)',
    async (enabled) => {
      runtime.setConsent(true);
      const s = await scope();
      const id = await bot(s, MANAGED_AUTO_MODEL_ID);
      autoEnabled = enabled;
      expect((await runtime.model.models(s)).map(({ id }) => id)).toEqual([
        'managed/test',
        'claude-fixture',
      ]);
      await runtime.send(s, { botId: id, commandId: uuid(), prompt: 'Hi', type: 'startRun' });
      await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('succeeded'));
      expect(calls.find((call) => call.method === 'POST')).toMatchObject({
        body: { model: 'claude-fixture' },
      });
      expect((await snapshot(s)).bots.find((b) => b.id === id)?.model).toBe('claude-fixture');
    },
  );

  it('blocks a depleted wallet, keeps the original payer, and lets an explicit retry use the selected model', async () => {
    runtime.setConsent(true);
    const s = await scope('acme'),
      id = await bot(s);
    wallet = 0;
    await runtime.send(s, { botId: id, commandId: uuid(), prompt: 'Hi', type: 'startRun' });
    await vi.waitFor(async () =>
      expect((await snapshot(s)).runs[0].reason).toBe('PANABOT_BILLING'),
    );
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
    wallet = 10;
    await runtime.send(s, {
      commandId: uuid(),
      expectedStatus: 'blocked',
      id: (await snapshot(s)).runs[0].id,
      type: 'retryRun',
    });
    await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('succeeded'));
    expect(calls.find((call) => call.method === 'POST')?.body.aicoBilling).toEqual({
      organizationId: 'acme',
      source: 'organization',
    });
  });

  it('uses billed amounts even when legacy token fields disagree, including zero and held readings', async () => {
    await expect(runtime.model.walletBalances(await scope(), false)).resolves.toEqual([
      { organizationId: null, remainingPi: '2000', stale: true },
      { organizationId: 'acme', remainingPi: '2000', stale: false },
    ]);
    wallet = 0;
    const scoped = await runtime.model.walletBalances(await scope('acme'), true);
    expect(scoped).toEqual([{ organizationId: 'acme', remainingPi: '0', stale: false }]);
  });

  it('journals the decrease from the billed wallet and the cost reported by the model stream', async () => {
    runtime.setConsent(true);
    const personal = await scope();
    const id = await bot(personal);
    modelText =
      frame('text', 'گزارش') +
      frame('resolved_model', 'mimo-v2.6-pro') +
      frame('usage', { cost: 0.00002 }) +
      frame('usage', {
        inputCachedTokens: 2,
        inputWriteCacheTokens: 1,
        totalInputTokens: 9,
        totalOutputTokens: 5,
        totalTokens: 14,
      }) +
      frame('stop', 'stop');
    await runtime.send(personal, {
      botId: id,
      commandId: uuid(),
      prompt: 'Check my team balance',
      type: 'startRun',
      walletOrganizationId: 'acme',
    });
    await vi.waitFor(async () =>
      expect((await snapshot(personal)).runs[0]).toMatchObject({
        requests: [
          {
            organizationId: 'acme',
            resolvedModelId: 'mimo-v2.6-pro',
            status: 'completed',
            totalTokens: 14,
            usage: {
              cacheCreation: 1,
              cachedInput: 2,
              costUsd: 0.00002,
              output: 5,
              uncachedInput: 7,
            },
            walletCharge: { beforePi: 2000, estimatedRemainingPi: 1600 },
          },
        ],
        status: 'succeeded',
      }),
    );
  });

  it('charges the selected organization wallet without moving a personal conversation', async () => {
    runtime.setConsent(true);
    const personal = await scope();
    const id = await bot(personal);
    wallet = 0;
    await runtime.send(personal, {
      botId: id,
      commandId: uuid(),
      prompt: 'Use my team wallet',
      type: 'startRun',
      walletOrganizationId: 'acme',
    });
    await vi.waitFor(async () =>
      expect((await snapshot(personal)).runs[0]).toMatchObject({
        reason: 'PANABOT_BILLING',
        walletOrganizationId: 'acme',
      }),
    );
    wallet = 100;
    await runtime.send(personal, {
      commandId: uuid(),
      expectedStatus: 'blocked',
      id: (await snapshot(personal)).runs[0].id,
      type: 'retryRun',
    });
    await vi.waitFor(async () =>
      expect((await snapshot(personal)).runs[0]).toMatchObject({
        requests: [{ organizationId: 'acme', status: 'completed' }],
        status: 'succeeded',
      }),
    );
    expect(
      calls.filter((call) => call.method === 'POST').map((call) => call.body.aicoBilling),
    ).toEqual([{ organizationId: 'acme', source: 'organization' }]);
    expect((await snapshot(await scope('acme'))).runs).toEqual([]);
  });

  it('rejects a different organization payer in an organization workspace and rejects a revoked payer before dispatch', async () => {
    runtime.setConsent(true);
    const team = await scope('acme');
    const personal = await scope();
    const id = await bot(personal);
    await expect(
      runtime.send(team, {
        botId: await bot(team),
        commandId: uuid(),
        prompt: 'Use another wallet',
        type: 'startRun',
        walletOrganizationId: 'other',
      }),
    ).rejects.toThrow('PANABOT_SCOPE_DENIED');
    organization = false;
    await runtime.send(personal, {
      botId: id,
      commandId: uuid(),
      prompt: 'Use a revoked wallet',
      type: 'startRun',
      walletOrganizationId: 'acme',
    });
    await vi.waitFor(async () =>
      expect((await snapshot(personal)).runs[0]).toMatchObject({
        reason: 'PANABOT_SCOPE_DENIED',
        status: 'blocked',
      }),
    );
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
  });

  it('survives a lost stream without replaying a possibly billed request', async () => {
    runtime.setConsent(true);
    const s = await scope(),
      id = await bot(s);
    modelText = frame('text', 'unfinished');
    await runtime.send(s, { botId: id, commandId: uuid(), prompt: 'Hi', type: 'startRun' });
    await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('needs_review'));
    await runtime.tick();
    await runtime.tick();
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    expect((await snapshot(s)).artifacts).toEqual([]);
  });

  it('keeps a managed chat reply when its terminal frame contains metering without a stop event', async () => {
    runtime.setConsent(true);
    const s = await scope('acme');
    const botId = await bot(s);
    const text = 'سلام! پاسخ آماده است.';
    modelText =
      frame('resolved_model', 'mimo-v2.6-pro') +
      frame('text', 'سلام! ') +
      frame('text', 'پاسخ آماده است.') +
      frame('usage', { totalInputTokens: 40, totalOutputTokens: 12, totalTokens: 52 }) +
      frame('speed', { totalTokens: 52 });
    await runtime.send(s, { botId, commandId: uuid(), prompt: 'سلام', type: 'startRun' });
    await vi.waitFor(async () => {
      const { runs, artifacts } = await snapshot(s);
      expect(runs[0]).toMatchObject({ result: text, status: 'succeeded' });
      expect(runs[0].requests).toMatchObject([
        {
          organizationId: 'acme',
          resolvedModelId: 'mimo-v2.6-pro',
          status: 'completed',
          totalTokens: 52,
        },
      ]);
      expect(artifacts).toHaveLength(1);
    });
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
  });

  it('keeps split textual tool markup out of streamed replies and preserves fenced examples', async () => {
    const prose = 'بگذارید وضعیت فعلی نما را کامل بخوانم:';
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of [
          frame('text', prose + '<too'),
          frame('text', 'l_call><function=desktop_get_window_state>'),
          frame('text', '</function></tool_call>'),
          frame('stop', 'stop'),
        ])
          controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    });
    const signal = new AbortController().signal;
    const preview = vi.fn();
    await expect(readModelTurn(body, signal, preview)).resolves.toMatchObject({
      calls: [],
      hasRawToolCall: true,
      text: prose,
    });
    expect(preview).toHaveBeenCalled();
    expect(preview.mock.calls.every(([value]) => value === prose)).toBe(true);

    const example = 'Example:\n\n```xml\n<tool_call><function=sample></function></tool_call>\n```';
    const fenced = new Response(frame('text', example) + frame('stop', 'stop')).body!;
    await expect(readModelTurn(fenced, signal)).resolves.toMatchObject({
      hasRawToolCall: false,
      text: example,
    });
  });

  it('still requires a complete reply when the stream ends without a successful stop event', async () => {
    const usage = frame('usage', { totalInputTokens: 5, totalOutputTokens: 2, totalTokens: 7 });
    const text = frame('text', 'Started');
    const incomplete = [
      usage,
      text + frame('usage', { totalTokens: 7 }),
      text + frame('usage', { totalInputTokens: 7, totalOutputTokens: 0, totalTokens: 7 }),
      text + usage + frame('text', ' continued'),
      text + usage + frame('reasoning_part', { content: ' unfinished', partType: 'text' }),
      text + usage + frame('stop', 'abort'),
      text + usage + frame('error', { type: 'gateway_error' }),
      text +
        frame('tool_calls', [
          { function: { arguments: '{}', name: 'ask_user' }, id: 'q1', index: 0, type: 'function' },
        ]) +
        usage,
    ];
    for (const fixture of incomplete) {
      await expect(
        readModelTurn(new Response(fixture).body!, new AbortController().signal),
      ).rejects.toThrow('PANABOT_REQUEST_UNCERTAIN');
    }
    const interrupted = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text + usage));
      },
      pull(controller) {
        controller.error(new Error('connection lost'));
      },
    });
    await expect(readModelTurn(interrupted, new AbortController().signal)).rejects.toThrow(
      'connection lost',
    );
  });

  it('accepts a metered, complete tool call without a stop frame and resumes the same workflow after answering', async () => {
    runtime.setConsent(true);
    const s = await scope('acme');
    const botId = await bot(s);
    const state = await runtime.send(s, {
      commandId: uuid(),
      name: 'Question handoff',
      steps: [
        { botId, instruction: 'Ask for the period.' },
        { botId, instruction: 'Summarize that period.' },
      ],
      type: 'saveWorkflow',
    });
    const [workflow] = state.workflows;
    const metering = frame('usage', {
      totalInputTokens: 40,
      totalOutputTokens: 10,
      totalTokens: 50,
    });
    reply = ({ messages }) => {
      const content = messages.at(-1)?.content;
      if (content === 'Q4') return frame('text', 'Period: Q4') + metering;
      if (content?.includes('Previous workflow step result:\nPeriod: Q4'))
        return frame('text', 'Q4 report') + metering;
      return (
        frame('tool_calls', [
          {
            function: { arguments: '{"question":', name: 'ask_user' },
            id: 'question-1',
            index: 0,
            type: 'function',
          },
        ]) +
        frame('tool_calls', [
          {
            function: { arguments: '"Which period?"}', name: null },
            id: 'question-1',
            index: 0,
            type: 'function',
          },
        ]) +
        metering
      );
    };
    await runtime.send(s, {
      commandId: uuid(),
      expectedRevision: workflow.revision,
      id: workflow.id,
      prompt: 'Prepare a report',
      type: 'startWorkflow',
    });
    const steps = async () =>
      (await snapshot(s)).runs.sort((a, b) => a.workflow!.step - b.workflow!.step);
    await vi.waitFor(async () => {
      expect((await steps()).map(({ status }) => status)).toEqual(['waiting_user', 'queued']);
    });
    const [first] = await steps();
    expect(first.questions).toEqual([{ answer: null, prompt: 'Which period?' }]);
    expect(first.requests).toMatchObject([{ status: 'completed', totalTokens: 50 }]);
    expect(calls.filter(({ method }) => method === 'POST')).toHaveLength(1);
    const answer = { answer: 'Q4', commandId: uuid(), id: first.id, type: 'answerRun' as const };
    await runtime.send(s, answer);
    await runtime.send(s, answer);
    await vi.waitFor(async () => {
      expect(await steps()).toMatchObject([
        { id: first.id, result: 'Period: Q4', status: 'succeeded' },
        { result: 'Q4 report', status: 'succeeded' },
      ]);
    });
    const posts = calls.filter(({ method }) => method === 'POST');
    expect(posts).toHaveLength(3);
    expect(posts.every(({ body }) => body.aicoBilling.organizationId === 'acme')).toBe(true);
  });

  it('rejects partial or unoffered tool calls when usage is the only terminal frame', async () => {
    const usage = frame('usage', { totalInputTokens: 12, totalOutputTokens: 3, totalTokens: 15 });
    for (const [name, args] of [
      ['ask_user', '{"question":'],
      ['ask_user', '[]'],
      ['unknown_tool', '{"question":"Continue?"}'],
    ]) {
      const chunks = frame('tool_calls', [
        { function: { arguments: args, name }, id: 'request-1', index: 0, type: 'function' },
      ]);
      await expect(
        readModelTurn(new Response(chunks + usage).body!, new AbortController().signal, undefined, [
          'ask_user',
        ]),
      ).rejects.toThrow('PANABOT_REQUEST_UNCERTAIN');
    }
  });

  it('revokes an in-flight device operation and rejects a late model response', async () => {
    runtime.setConsent(true);
    hold = true;
    const s = await scope(),
      id = await bot(s);
    await runtime.send(s, { botId: id, commandId: uuid(), prompt: 'Hi', type: 'startRun' });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    runtime.setConsent(false);
    release?.();
    runtime.setConsent(true);
    const state = await snapshot(s);
    expect(state.runs[0].status).toBe('needs_review');
    expect(state.artifacts).toEqual([]);
  });

  it('parses split UTF-8 content parts and rejects unrecognized IPC commands and malformed ids', async () => {
    const bytes = new TextEncoder().encode(
      frame('content_part', { content: 'سلام', partType: 'text' }) + frame('stop', 'stop'),
    );
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    expect((await readModelTurn(body, new AbortController().signal)).text).toBe('سلام');
    expect(() => readCommand({ commandId: uuid(), type: 'unknown' })).toThrow(
      'PANABOT_INVALID_INPUT',
    );
    expect(() =>
      readCommand({
        commandId: uuid(),
        expectedStatus: 'needs_review',
        id: uuid(),
        reviewConfirmed: false,
        type: 'retryRun',
      }),
    ).toThrow('PANABOT_INVALID_INPUT');
    expect(() => new PanabotFiles(root).path('../outside', 'report')).toThrow(
      'PANABOT_INVALID_INPUT',
    );
  });

  it('keeps a question pending through a process restart and uses one explicit answer on the same mission', async () => {
    runtime.setConsent(true);
    const s = await scope(),
      botId = await bot(s);
    modelText =
      frame('tool_calls', [
        {
          function: { arguments: JSON.stringify({ question: 'Which quarter?' }), name: 'ask_user' },
          id: 'q1',
          index: 0,
          type: 'function',
        },
      ]) + frame('stop', 'tool_calls');
    await runtime.send(s, { botId, commandId: uuid(), prompt: 'Prepare report', type: 'startRun' });
    await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('waiting_user'));
    const model = runtime.model;
    runtime.close();
    runtime = new PanabotRuntime(new PanabotInstallation(root), model, root);
    await runtime.tick();
    const [run] = (await snapshot(s)).runs;
    expect(run.questions).toEqual([{ answer: null, prompt: 'Which quarter?' }]);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    modelText = frame('text', 'Done') + frame('usage', { totalTokens: 17 }) + frame('stop', 'stop');
    const answer = { answer: 'Q4', commandId: uuid(), id: run.id, type: 'answerRun' as const };
    await runtime.send(s, answer);
    await runtime.send(s, answer);
    await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('succeeded'));
    const requests = calls.filter((c) => c.method === 'POST');
    expect(requests).toHaveLength(2);
    expect(requests[1].body.messages.at(-1)).toEqual({ content: 'Q4', role: 'user' });
    expect((await snapshot(s)).runs[0].requests?.at(-1)).toMatchObject({
      organizationId: null,
      status: 'completed',
      totalTokens: 17,
    });
  });

  it.each([
    '../note.md',
    'C:\\note.txt',
    'a:b.txt',
    'NUL.txt',
    'LPT¹.log',
    'note.exe',
    'note.md.',
    'a\u202Etxt.md',
  ])('rejects nonportable or unsafe output name %s', (name) => {
    expect(() => requestedFile(JSON.stringify({ name, content: '' }))).toThrow(
      'PANABOT_TOOL_INPUT',
    );
  });

  it('creates the requested named file in the workspace and preserves the separate chat reply', async () => {
    runtime.setConsent(true);
    const s = await scope();
    const botId = await bot(s);
    const name = 'یادداشت.md';
    const content = '# برنامه\n- چای';
    reply = ({ messages, tools }) => {
      if (messages.at(-1)?.role === 'tool')
        return frame('text', 'Your file is ready.') + frame('stop', 'stop');
      if (!tools?.some((tool) => tool.function.name === 'create_text_file')) return modelText;
      return (
        frame('tool_calls', [
          {
            function: { arguments: JSON.stringify({ content, name }), name: 'create_text_file' },
            id: 'file',
            index: 0,
            type: 'function',
          },
        ]) + frame('stop', 'tool_calls')
      );
    };
    await runtime.send(s, {
      botId,
      commandId: uuid(),
      prompt: 'Create یادداشت.md for me',
      type: 'startRun',
    });
    await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('succeeded'));
    const state = await snapshot(s);
    expect(state.artifacts.map((file) => file.name)).toEqual([name]);
    expect(state.runs[0].result).toBe('Your file is ready.');
    const file = state.artifacts[0];
    expect(
      await readFile(nodePath.join(scopeDirectory(root, s), 'files', file.id, name), 'utf8'),
    ).toBe(content);
  });

  it('runs a selected-file search locally and sends only a bounded result to the same payer', async () => {
    runtime.setConsent(true);
    const s = await scope(),
      botId = await bot(s);
    const file = nodePath.join(root, 'poem.txt');
    await writeFile(file, 'first\nneedle is here\nlast\n');
    const attachment = await runtime.withWorkspace(s, async ({ files, repo }) => {
      const added = await files.importSelected(file);
      repo.addAttachment(added);
      return added;
    });
    reply = ({ messages }) =>
      messages.at(-1)?.role === 'tool'
        ? frame('text', 'Found') + frame('stop', 'stop')
        : frame('tool_calls', [
            {
              function: { arguments: '{"file":', name: 'search_selected_text' },
              id: 'tool1',
              index: 0,
              type: 'function',
            },
          ]) +
          frame('tool_calls', [
            {
              function: { arguments: '"' + attachment.id + '","text":"needle"}', name: null },
              id: 'tool1',
              index: 0,
              type: 'function',
            },
          ]) +
          frame('stop', 'tool_calls');
    await runtime.send(s, {
      attachmentIds: [attachment.id],
      botId,
      commandId: uuid(),
      prompt: 'Find a line',
      type: 'startRun',
    });
    await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('succeeded'));
    const requests = calls.filter((c) => c.method === 'POST');
    expect(requests).toHaveLength(2);
    expect(requests[1].body.messages.at(-1)).toMatchObject({
      content: JSON.stringify([{ line: 2, text: 'needle is here' }]),
      role: 'tool',
      tool_call_id: 'tool1',
    });
    expect(requests.every((call) => call.body.aicoBilling.source === 'personal')).toBe(true);
    expect((await snapshot(s)).runs[0].requests).toHaveLength(2);
  });

  it('does not forward another issuer’s token, even to a newly selected HTTPS server', async () => {
    const fetcher = vi.fn();
    const account = new PanabotManagedModel(
      {
        getAccessToken: async () => token(),
        getDesktopBootstrapIdentity: () => ({ isIdentityResolved: true, userId: owner }),
        getRemoteServerUrl: async () => 'https://new.example.com',
        isTokenExpiringSoon: () => true,
        refreshAccessToken: vi.fn(() => {
          throw new Error('unexpected refresh');
        }),
      },
      fetcher,
    );
    await expect(account.organizations((await account.identity())!.ownerKey)).rejects.toThrow(
      'PANABOT_SIGN_IN',
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['never granted', 'stopped during dispatch'] as const)(
    'does not execute desktop input when %s',
    async (state) => {
      const model = runtime.model;
      const personal = await scope();
      runtime.close();
      const lease = {
        signal: new AbortController().signal,
        tools: [
          {
            type: 'function',
            function: { name: 'desktop_click', description: 'Click', parameters: {} },
          },
        ],
        call: vi.fn(async () => ({ text: 'clicked' })),
      };
      let enabled = state === 'stopped during dispatch';
      runtime = new PanabotRuntime(
        new PanabotInstallation(root),
        model,
        root,
        undefined,
        undefined,
        () => (enabled ? lease : undefined),
      );
      runtime.setConsent(true);
      const botId = await bot(personal);
      let advertised = false;
      reply = ({ tools }) => {
        advertised = !!tools?.some((tool) => tool.function.name === 'desktop_click');
        enabled = false;
        return (
          frame('tool_calls', [
            {
              function: { arguments: '{}', name: 'desktop_click' },
              id: 'desktop-action',
              index: 0,
              type: 'function',
            },
          ]) + frame('stop', 'tool_calls')
        );
      };
      await runtime.send(personal, {
        botId,
        commandId: uuid(),
        prompt: 'Click the test window',
        type: 'startRun',
      });
      await vi.waitFor(async () =>
        expect((await snapshot(personal)).runs[0]).toMatchObject({
          status: 'needs_review',
          reason: 'PANABOT_COMPUTER_STOPPED',
        }),
      );
      expect(advertised).toBe(state === 'stopped during dispatch');
      expect(lease.call).not.toHaveBeenCalled();
    },
  );

  it('offers the browser tool only to the bot holding a handed-over, scoped selection', async () => {
    const model = runtime.model;
    const s = await scope();
    runtime.close();
    let allowedBot = '';
    const reader = {
      available: (target: PanabotScope, id: string) =>
        target.ownerKey === s.ownerKey && target.organizationId === null && id === allowedBot,
      read: vi.fn(async () => ({ origin: 'https://docs.example', text: 'A selected passage' })),
    };
    runtime = new PanabotRuntime(
      new PanabotInstallation(root),
      model,
      root,
      undefined,
      () => reader,
    );
    runtime.setConsent(true);
    allowedBot = await bot(s);
    reply = ({ messages }) =>
      messages.at(-1)?.role === 'tool'
        ? frame('text', 'Done') + frame('stop', 'stop')
        : frame('tool_calls', [
            {
              function: { arguments: '{}', name: 'read_selected_browser_text' },
              id: 'b1',
              index: 0,
              type: 'function',
            },
          ]) + frame('stop', 'tool_calls');
    await runtime.send(s, {
      botId: allowedBot,
      commandId: uuid(),
      prompt: 'Read my selection',
      type: 'startRun',
    });
    await vi.waitFor(async () => expect((await snapshot(s)).runs[0].status).toBe('succeeded'));
    expect(reader.read).toHaveBeenCalledWith(s, allowedBot);
    const posts = calls.filter((call) => call.method === 'POST');
    expect(
      posts[0].body.tools.some(
        (tool: { function: { name: string } }) =>
          tool.function.name === 'read_selected_browser_text',
      ),
    ).toBe(true);
    expect(posts[1].body.messages.at(-1).content).toContain('A selected passage');
  });

  it('honors revocation for other signed-out accounts and preserves a newer installation record', async () => {
    runtime.setConsent(true);
    const first = await scope();
    const botId = await bot(first);
    await runtime.withWorkspace(first, ({ repo }) =>
      repo.execute({ botId, commandId: uuid(), prompt: 'Later', type: 'startRun' }),
    );
    owner = 'second';
    runtime.interrupt('PANABOT_ACCOUNT_CHANGED');
    await snapshot(await scope());
    runtime.setConsent(false);
    runtime.setConsent(true);
    owner = 'first-user';
    await runtime.tick();
    expect((await snapshot(first)).runs[0].status).toBe('paused');
    expect(calls.filter((call) => call.method === 'POST')).toEqual([]);
    const config = nodePath.join(root, 'panabot', 'installation.json'),
      newer = '{"version":42,"consent":true}';
    await writeFile(config, newer);
    const app = new PanabotInstallation(root);
    expect(app.consent).toBe(false);
    expect(() => app.setConsent(true)).toThrow('PANABOT_INSTALLATION_NEWER');
    expect(await readFile(config, 'utf8')).toBe(newer);
  });
});

describe('approvalPreview (QA B03)', () => {
  it('keeps short text unchanged', () => {
    expect(approvalPreview('approve this')).toBe('approve this');
  });

  it('keeps the tail visible when truncating, instead of hiding the last clause', () => {
    const text = `${'a'.repeat(2500)} PRICE=$2`;
    const preview = approvalPreview(text);
    expect(preview.startsWith('a'.repeat(100))).toBe(true);
    expect(preview).toContain('chars omitted');
    expect(preview.endsWith('PRICE=$2')).toBe(true);
    expect(preview).toContain('PRICE=$2');
  });
});
