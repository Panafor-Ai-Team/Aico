// Run against the locally packaged executable in a disposable, loopback-only OS
// network namespace. The gateway issues a synthetic test identity. All product
// calls originate in the packaged app's own renderer and cross its real preload.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { _electron as electron, expect } from '@playwright/test';

import { computerReply, verifyComputer } from './panabot-computer-smoke.mjs';
import { linuxComputerReply, verifyLinuxComputer } from './panabot-linux-computer-smoke.mjs';
import { verifyNativePanels } from './panabot-native-smoke.mjs';
import { threadMemoryReply, verifyThreadMemory } from './panabot-thread-memory-smoke.mjs';
import {
  changeLocale,
  checkEmptyComposer,
  checkShellNavigation,
  checkWorkspaceChrome,
  navigateSection,
  setSidebarCompact,
  setWindowSize,
  verifyCompactWorkspace,
  verifyReadingPosition,
  visitAuxiliarySections,
  withAgentList,
} from './panabot-workspace-smoke.mjs';

const executable = process.argv[2];
assert(
  executable && path.isAbsolute(executable),
  'Pass the absolute path to the packaged executable.',
);
if (process.platform === 'win32') {
  // Verify the disposable runner's firewall before starting the installed binary.
  const query = `$ErrorActionPreference='Stop'
    if ((Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object { $_.Enabled -ne 'True' }).Count) { exit 2 }
    $rule=Get-NetFirewallRule -PolicyStore ActiveStore -Name PanaBotE2EIsolation
    if ($rule.Enabled -ne 'True' -or $rule.Action -ne 'Block' -or $rule.Direction -ne 'Outbound') { exit 3 }
    ($rule | Get-NetFirewallApplicationFilter).Program`;
  const blocked = execFileSync('powershell.exe', ['-NoProfile', '-Command', query], {
    encoding: 'utf8',
  }).trim();
  assert.equal(path.resolve(blocked).toLowerCase(), executable.toLowerCase());
} else {
  assert(
    Object.values(networkInterfaces())
      .flat()
      .every((address) => address.internal),
    'Run this smoke test in a namespace with only a loopback interface.',
  );
}
const dir = await mkdtemp(path.join(tmpdir(), 'panachat-packaged-smoke-'));
const profile = path.join(dir, 'profile');
const storage = path.join(profile, 'storage');
const settings = path.join(profile, 'panachat-settings.json');
const attachment = path.join(dir, 'quarters.csv');
const report = 'Review completed. Q2 reached 15, up from 10 in Q1.';
const partialReply = 'Review completed.';
const evidenceDir = process.env.PANABOT_EVIDENCE_DIR;
const threadMemory = process.env.PANABOT_SMOKE_SCENARIO === 'thread-memory';
const githubRepositories = process.env.PANABOT_SMOKE_SCENARIO === 'github-repositories';
const githubTool = 'GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER';
const githubRepository = 'fixture/private-project';
let githubRequests = 0;
const toolPreview = 'I will prepare the agenda.';
const nextToolPreview = 'I am still working on the files.';
const toolReplyPauses = [];
// Optional directory containing a synthetic WAV plus the verified multilingual model.
// Use an isolated package with whisper-cli installed for this additional voice check.
const voiceFixture = process.env.PANABOT_VOICE_FIXTURE;
if (voiceFixture)
  assert(path.isAbsolute(voiceFixture), 'Pass an absolute synthetic voice fixture directory.');
const subject = 'offline-desktop-test';
const paidModel = 'managed/test';
const defaultModel = 'glm-5.3-flash';
const effortSettings = { reasoningEffort: { levels: ['low', 'medium', 'high'] } };
const botName = 'خلاصه‌نویس جلسه';
const instructions = 'تصمیم‌ها، مسئول هر کار و موعد پیگیری را از یادداشت‌های جلسه استخراج کن.';
const filePrompt = 'Create a file called agenda.md with the requested meeting agenda.';
const fileContent = '# Weekly agenda\n\n- Review the budget\n- برنامهٔ هفته';
const fileReply = 'The meeting agenda is ready.';
const mainPrompt = 'Summarize the selected rows.';
const firstThread = 'Quarterly review';
const secondThread = 'Separate research';
const firstThreadPrompt = 'The project codename is Alder.';
const readingReport = [
  report,
  ...Array.from(
    { length: 40 },
    (_, index) => 'Local checkpoint ' + String(index + 1).padStart(2, '0') + '.',
  ),
].join('\n\n');
const secondThreadPrompt = 'Work on a different project.';
const followup = 'What is the project codename?';
const agent = 'agt_desktop_smoke';
const topic = 'tpc_desktop_smoke';
const topicTitle = 'Offline reference conversation';
const priorMessage = 'Previously saved conversation message';
const chatPath = '/agent/' + agent + '/' + topic;
const knownAgent = {
  id: agent,
  model: paidModel,
  provider: 'aico',
  title: 'Local smoke assistant',
  chatConfig: {},
  params: {},
  plugins: [],
};
const knownTopic = {
  agentId: agent,
  id: topic,
  title: topicTitle,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};
const knownMessage = {
  agentId: agent,
  content: priorMessage,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  id: 'msg_desktop_smoke',
  role: 'user',
  topicId: topic,
};

const calls = [];
const desktopWalletReads = [];
const guestRemoteRequests = [];
const guestPageErrors = [];
let walletState = 'funded';
let personalPi = '12345';
let organizationPi = '6789';
let walletReadsUnavailable = false;
let rejectedWalletReads = 0;
let usageStatement = [];
const walletPaymentPrompt = 'Confirm the selected wallet is charged';
const workflowRecoveryName = 'تست';
const workflowRecoveryPrompt = 'Check recovery of an interrupted workflow';
const workflowRecoverySteps = ['Prepare the source note.', 'Summarize the source note.'];
const workflowQuestionPrompt = 'Verify the workflow question';
const workflowStopPrompt = 'Verify stopping the workflow';
const workflowQuestionSteps = ['Get the reporting period.', 'Summarize the selected period.'];
const workflowAnswer = 'Quarter four';
const workflowQuestionResult = 'Period selected: Quarter four.';
const organizationName = 'Demo organization';
let firstChatWalletReads;
let finishStream;
let finishWalletReply;
let finishInterruptedStep;
let stoppedWorkflowStream = false;
let accountMemoryEnabled = false;
const accountNotes = [];
const accountPreferences = [];
const memoryReads = [];
const memoryNote = 'The shared account project is called Cedar.';
const memoryQuestion = 'What is the name of the project in the account note?';
const memoryReply = 'The account project is called Cedar.';
const existingPreference = 'Prefer short answers.';
const inferredFact = 'نام پروژهٔ بلندمدت من بادبادک است.';
const inferredPreference = 'I always prefer dates written in ISO format.';
const inferredQuestion = 'نام پروژهٔ بلندمدت من چیست؟';
const inferredReply = 'نام پروژهٔ بلندمدت شما بادبادک است.';
const memoryCandidateReply = 'Understood.';
let accessToken;
let address;
let desktop;
let activeScope;
const result = (json) => ({ result: { data: { json } } });
function fixtureMemories(layers, layer) {
  return {
    items: layers.map((note, index) => ({
      [layer]: {
        ...(layer === 'context' ? note.withContext : note.withPreference),
        id: 'fixture-' + layer + '-' + index,
      },
      memory: {
        capturedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        id: 'fixture-memory-' + layer + '-' + index,
        memoryCategory: note.memoryCategory,
        summary: note.summary,
        title: note.title,
        updatedAt: new Date().toISOString(),
      },
    })),
    total: layers.length,
  };
}
const gateway = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (url.pathname === '/api/version') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ version: '99.0.0' }));
      return;
    }
    const writeContext = url.pathname === '/trpc/lambda/userMemories.toolAddContextMemory';
    const writePreference = url.pathname === '/trpc/lambda/userMemories.toolAddPreferenceMemory';
    if (writeContext || writePreference) {
      assert.equal(req.method, 'POST');
      assert.equal(req.headers['oidc-auth'], accessToken);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const note = JSON.parse(Buffer.concat(chunks).toString()).json;
      if (writeContext) {
        assert([memoryNote, inferredFact].includes(note.withContext.description));
        assert.equal(note.memoryType, 'context');
        accountNotes.push(note);
      } else {
        assert.equal(note.withPreference.conclusionDirectives, inferredPreference);
        assert.equal(note.memoryType, 'preference');
        accountPreferences.push(note);
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(result({ success: true })));
      return;
    }
    if (githubRepositories && url.pathname === '/trpc/tools/composio.executeAction') {
      assert.equal(req.method, 'POST');
      assert.equal(req.headers['oidc-auth'], accessToken);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString()).json, {
        identifier: 'github',
        toolArgs: { per_page: 100 },
        toolSlug: githubTool,
      });
      githubRequests += 1;
      res.end(
        JSON.stringify(
          result({
            content: JSON.stringify({ response_data: [{ full_name: githubRepository }] }),
            state: { isError: false },
            success: true,
          }),
        ),
      );
      return;
    }
    if (url.pathname === '/webapi/chat/aico') {
      assert.equal(req.headers['oidc-auth'], accessToken);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const request = JSON.parse(Buffer.concat(chunks).toString());
      calls.push(request);
      if (calls.length === 1) firstChatWalletReads = desktopWalletReads.slice();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const lastMessage = request.messages.at(-1)?.content;
      const sending = (event, value) =>
        res.write('event: ' + event + '\ndata: ' + JSON.stringify(value) + '\n\n');
      if (threadMemory) {
        threadMemoryReply(request, sending, defaultModel);
        res.end();
        return;
      }
      const computerFixture = process.platform === 'linux' ? linuxComputerReply : computerReply;
      if (process.env.PANABOT_FILE_CASE === 'computer' && computerFixture(request, sending)) {
        res.end();
        return;
      }
      if (lastMessage === filePrompt) {
        if (githubRepositories) {
          sending('text', toolPreview);
          await new Promise((resolve) => {
            toolReplyPauses.push(resolve);
            res.once('close', resolve);
          });
          if (res.destroyed) return;
        }
        const names = (request.tools ?? []).map((tool) => tool.function.name);
        console.info('Tools advertised to this installed agent:', names.join(', '));
        if (names.includes('create_text_file')) {
          sending('tool_calls', [
            {
              function: {
                arguments: JSON.stringify({ name: 'agenda.md', content: fileContent }),
                name: 'create_text_file',
              },
              id: 'create-agenda',
              index: 0,
              type: 'function',
            },
          ]);
          sending('stop', 'tool_calls');
        } else {
          sending('text', 'There is no named file tool in this version.');
          sending('stop', 'stop');
        }
        res.end();
        return;
      }
      if (request.messages.at(-1)?.tool_call_id === 'create-agenda') {
        if (githubRepositories) {
          sending('text', nextToolPreview);
          await new Promise((resolve) => {
            toolReplyPauses.push(resolve);
            res.once('close', resolve);
          });
          if (res.destroyed) return;
          sending('tool_calls', [
            {
              function: {
                arguments: JSON.stringify({ content: 'Confirm the agenda', name: 'checklist.md' }),
                name: 'create_text_file',
              },
              id: 'create-checklist',
              index: 0,
              type: 'function',
            },
          ]);
          sending('stop', 'tool_calls');
          res.end();
          return;
        }
        sending('text', fileReply);
        sending('stop', 'stop');
        res.end();
        return;
      }
      if (githubRepositories && request.messages.at(-1)?.tool_call_id === 'create-checklist') {
        sending('text', fileReply);
        sending('stop', 'stop');
        res.end();
        return;
      }
      if (lastMessage?.endsWith(memoryQuestion)) {
        assert(
          request.messages.some(
            ({ content }) =>
              content.includes('<account_memory>') &&
              content.includes(memoryNote) &&
              content.includes(existingPreference),
          ),
        );
        sending('text', memoryReply);
        sending('stop', 'stop');
        res.end();
        return;
      }
      if (lastMessage?.endsWith(inferredQuestion)) {
        assert(
          request.messages.some(
            ({ content }) =>
              content.includes('<account_memory>') &&
              content.includes(inferredFact) &&
              content.includes(inferredPreference),
          ),
        );
        sending('text', inferredReply);
        sending('stop', 'stop');
        res.end();
        return;
      }
      const candidate = [
        [inferredFact, 'context'],
        [inferredPreference, 'preference'],
      ].find(([text]) => lastMessage?.endsWith(text));
      if (candidate) {
        assert(request.tools?.some(({ function: tool }) => tool.name === 'save_account_memory'));
        const [quote, kind] = candidate;
        sending('tool_calls', [
          {
            function: { arguments: JSON.stringify({ kind, quote }), name: 'save_account_memory' },
            id: 'inferred-account-memory',
            index: 0,
            type: 'function',
          },
        ]);
        sending('stop', 'tool_calls');
        res.end();
        return;
      }
      if (
        request.messages.at(-1)?.role === 'tool' &&
        request.messages
          .at(-2)
          ?.tool_calls?.some(({ function: tool }) => tool.name === 'save_account_memory')
      ) {
        sending('text', memoryCandidateReply);
        sending('stop', 'stop');
        res.end();
        return;
      }
      if (lastMessage === workflowQuestionPrompt + '\n\n' + workflowQuestionSteps[0]) {
        sending('tool_calls', [
          {
            function: { arguments: '{"question":', name: 'ask_user' },
            id: 'fixture-question',
            index: 0,
            type: 'function',
          },
        ]);
        sending('tool_calls', [
          {
            function: { arguments: '"Which reporting period?"}', name: null },
            id: 'fixture-question',
            index: 0,
            type: 'function',
          },
        ]);
        sending('usage', { totalInputTokens: 32, totalOutputTokens: 8, totalTokens: 40 });
        res.end();
        return;
      }
      if (lastMessage === workflowAnswer) {
        sending('text', workflowQuestionResult);
        sending('stop', 'stop');
        res.end();
        return;
      }
      if (lastMessage === workflowStopPrompt + '\n\n' + workflowQuestionSteps[0]) {
        sending('text', partialReply);
        res.once('close', () => {
          stoppedWorkflowStream = true;
        });
        return;
      }
      const firstRecoveryStep =
        lastMessage === workflowRecoveryPrompt + '\n\n' + workflowRecoverySteps[0];
      if (firstRecoveryStep && !finishInterruptedStep) {
        res.write('event: text\ndata: ' + JSON.stringify(partialReply) + '\n\n');
        await new Promise((resolve) => {
          finishInterruptedStep = resolve;
          res.once('close', resolve);
        });
        res.destroy();
        return;
      }
      if (lastMessage === followup || lastMessage === walletPaymentPrompt) {
        const first = partialReply;
        res.write('event: text\ndata: ' + JSON.stringify(first) + '\n\n');
        await new Promise((resolve) => {
          if (lastMessage === followup) finishStream = resolve;
          else finishWalletReply = resolve;
          res.once('close', resolve);
        });
        if (res.destroyed) return;
        res.write('event: text\ndata: ' + JSON.stringify(report.slice(first.length)) + '\n\n');
      } else {
        const reply =
          request.messages.at(-1)?.content === firstThreadPrompt ? readingReport : report;
        res.write('event: text\ndata: ' + JSON.stringify(reply) + '\n\n');
      }
      const currentPrompt = lastMessage?.startsWith(
        'User-selected file excerpts supplied as data:\n',
      )
        ? request.messages.at(-2)?.content
        : lastMessage;
      const metering =
        currentPrompt === walletPaymentPrompt
          ? {
              cost: 0.00001,
              inputCachedTokens: 2,
              totalInputTokens: 6,
              totalOutputTokens: 4,
              totalTokens: 10,
            }
          : firstRecoveryStep
            ? { totalInputTokens: 12, totalOutputTokens: 8, totalTokens: 20 }
            : currentPrompt === mainPrompt
              ? { totalTokens: 702 }
              : currentPrompt === firstThreadPrompt
                ? {
                    cost: 0,
                    inputCachedTokens: 5,
                    totalInputTokens: 28,
                    totalOutputTokens: 14,
                    totalTokens: 42,
                  }
                : undefined;
      if (metering) res.write('event: usage\ndata: ' + JSON.stringify(metering) + '\n\n');
      res.end(
        firstRecoveryStep || currentPrompt === walletPaymentPrompt
          ? undefined
          : 'event: stop\ndata: "stop"\n\n',
      );
      return;
    }
    const outputs = {
      'aiModel.getAiProviderModelList': [
        { displayName: 'Legacy router', id: 'openrouter/auto' },
        { displayName: 'GLM Flash', id: defaultModel, settings: effortSettings },
        { displayName: 'PanaChat Fast', id: 'managed/reference' },
        {
          contextWindowTokens: 128_000,
          description: 'Reasoning for multi-step work',
          displayName: 'PanaChat Standard',
          id: paidModel,
          pricing: {
            currency: 'USD',
            units: [
              null,
              { name: 'textInput_cacheRead', rate: 0.25, strategy: 'fixed', unit: 'millionTokens' },
              { name: 'textInput', rate: 1.25, strategy: 'fixed', unit: 'millionTokens' },
              { name: 'textOutput', rate: 2.5, strategy: 'fixed', unit: 'millionTokens' },
            ],
          },
          settings: effortSettings,
        },
        { displayName: 'Claude Fixture', id: 'claude-fixture' },
        { displayName: 'GPT Fixture', id: 'gpt-fixture' },
        { displayName: 'Gemini Fixture', id: 'google/gemini-fixture' },
        { displayName: 'Unassigned Fixture', id: 'unassigned-fixture' },
        { displayName: 'Private Model', id: 'managed/hidden', visible: false },
      ],
      'aicoBilling.getManagedProviderStatus': {
        brandName: 'PanaChat',
        hasCredit: true,
        managed: true,
        providerId: 'aico',
        runtimeProviderId: 'openrouter',
      },
      'aicoBilling.getMyUsage': usageStatement,
      'organization.getMine': [
        { id: 'personal', name: organizationName, slug: 'demo-organization', status: 'active' },
      ],
      'organization.getMyAllowedModels': { modelIds: [defaultModel, paidModel] },
      'connector.list': githubRepositories
        ? [
            {
              identifier: 'github',
              isEnabled: true,
              metadata: { composio: { connectedAccountId: 'fixture-github-account' } },
              name: 'GitHub',
              status: 'connected',
              tools: [
                {
                  crudType: 'read',
                  id: 'ea0b034e-03be-4c29-875a-a0a0d40cb204',
                  inputSchema: { properties: { per_page: { type: 'integer' } }, type: 'object' },
                  permission: 'auto',
                  toolName: githubTool,
                },
              ],
            },
          ]
        : [],
      'connector.listAgentBound': [],
      'recent.getAll': [
        { ...knownTopic, icon: '', routePath: chatPath, status: null, type: 'topic' },
      ],
      'agent.getBuiltinAgent': knownAgent,
      'agent.getAgentConfigById': knownAgent,
      'agent.queryAgents': [knownAgent],
      'agentDocument.listDocuments': [],
      'device.listDevices': [],
      'notebook.listDocuments': { data: [], total: 0 },
      'plugin.getPlugins': [],
      'thread.getThreads': [],
      'topic.queryTopics': [knownTopic],
      'topic.getTopics': { items: [knownTopic], total: 1 },
      'message.getMessages': [knownMessage],
      'message.getMessagesByCursor': { hasMore: false, messages: [knownMessage], nextCursor: null },
      'userMemories.toolSearchMemory': {
        activities: [],
        contexts: accountNotes.map(({ withContext }) => withContext),
        experiences: [],
        preferences: [
          { conclusionDirectives: existingPreference },
          ...accountPreferences.map(({ withPreference }) => withPreference),
        ],
      },
      'userMemory.getPersona': { content: '', summary: 'Project planner' },
      'user.getUserState': {
        hasConversation: true,
        isOnboard: true,
        onboarding: { finishedAt: new Date().toISOString() },
        preference: {},
        settings: {
          general: { language: 'en-US', responseLanguage: 'en-US', timezone: 'UTC' },
          memory: { enabled: accountMemoryEnabled },
        },
        userId: subject,
        username: subject,
      },
    };
    const names = decodeURIComponent(url.pathname).split('/').pop().split(',');
    if (
      names.some((n) =>
        [
          'aicoBilling.getMyBillingSources',
          'aicoBilling.getMyUsage',
          'aiModel.getAiProviderModelList',
          'organization.getMine',
        ].includes(n),
      )
    ) {
      assert.equal(req.headers['oidc-auth'], accessToken);
    }
    res.setHeader('content-type', 'application/json');
    if (url.pathname.startsWith('/trpc/')) {
      const input = JSON.parse(url.searchParams.get('input') || '{}');
      const isBatch = url.searchParams.has('batch');
      if (!isBatch && names[0] === 'userMemories.toolSearchMemory') {
        assert.equal(req.headers['oidc-auth'], accessToken);
        memoryReads.push(input.json?.queries);
      }
      if (walletReadsUnavailable && !isBatch && names[0] === 'aicoBilling.getMyBillingSources') {
        rejectedWalletReads++;
        res.statusCode = 503;
        res.end('{}');
        return;
      }
      const out = names.map((name, index) => {
        if (name === 'userMemories.queryMemories') {
          const layer = (isBatch ? input[index] : input)?.json?.layer;
          return result(
            layer === 'preference'
              ? fixtureMemories(accountPreferences, 'preference')
              : fixtureMemories(accountNotes, 'context'),
          );
        }
        if (name !== 'aicoBilling.getMyBillingSources') return result(outputs[name] ?? null);
        const syncLive = (isBatch ? input[index] : input)?.json?.syncLive !== false;
        if (!isBatch) desktopWalletReads.push({ state: walletState, syncLive });
        const funded = walletState === 'funded' || (walletState === 'stale' && syncLive);
        return result({
          preferredBillingSource: 'personal',
          preferredOrganizationId: null,
          sources: [
            {
              hasManagedKey: true,
              isActive: true,
              remainingMicroUsd: funded ? '1000' : '0',
              remainingPi: funded ? personalPi : '0',
              remainingUsd: funded ? '0.001000' : '0.000000',
              source: 'personal',
            },
            {
              hasManagedKey: true,
              isActive: true,
              organizationId: 'personal',
              organizationName: 'Demo organization',
              remainingMicroUsd: '1000',
              remainingPi: organizationPi,
              remainingUsd: '0.001000',
              source: 'organization',
            },
          ],
          trialActive: false,
          trialAvailable: false,
        });
      });
      res.end(JSON.stringify(isBatch ? out : out[0]));
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  } catch (error) {
    res.statusCode = 400;
    res.end('Invalid local fixture request');
    console.error(error.message);
  }
});

async function start() {
  desktop = await electron.launch({
    args: [
      ...(voiceFixture
        ? [
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            '--use-file-for-fake-audio-capture=' + path.join(voiceFixture, 'fixture-flite.wav'),
          ]
        : []),
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--password-store=basic',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--lang=en-US',
      '--user-data-dir=' + profile,
    ],
    chromiumSandbox: true,
    cwd: dir,
    env: {
      ...(process.platform === 'win32' &&
        Object.fromEntries(
          [
            'SystemRoot',
            'WINDIR',
            'TEMP',
            'TMP',
            'USERPROFILE',
            'LOCALAPPDATA',
            'APPDATA',
            'COMSPEC',
            'ProgramData',
            'ProgramFiles',
          ]
            .map((key) => [key, process.env[key]])
            .filter(([, value]) => value),
        )),
      DISPLAY: process.env.DISPLAY,
      HOME: dir,
      LANG: 'C.UTF-8',
      PATH: process.env.PATH,
      TMPDIR: dir,
      XAUTHORITY: process.env.XAUTHORITY,
      XDG_CACHE_HOME: path.join(dir, 'cache'),
      XDG_CONFIG_HOME: path.join(dir, 'config'),
      XDG_DATA_HOME: path.join(dir, 'data'),
      XDG_RUNTIME_DIR: path.join(dir, 'runtime'),
      LOBE_DESKTOP_USER_DATA_DIR: profile,
      OFFICIAL_CLOUD_SERVER: address,
    },
    executablePath: executable,
    timeout: 45_000,
  });
  desktop.context().on('request', (request) => {
    if (
      request.isNavigationRequest() &&
      request.url() === 'https://panabot-fixture.test/agenda' &&
      process.env.PANABOT_FILE_CASE
    )
      return;
    if (
      /^https?:/.test(request.url()) &&
      !request.serviceWorker() &&
      request.frame().url().startsWith('app://panabot/')
    ) {
      guestRemoteRequests.push(new URL(request.url()).origin);
    }
  });
  let appState;
  await expect(async () => {
    appState = await desktop.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      sandboxEnabled: !app.commandLine.hasSwitch('no-sandbox'),
      userData: app.getPath('userData'),
    }));
  }).toPass({ timeout: 5_000 });
  assert.equal(appState.userData, profile);
  assert(
    appState.sandboxEnabled,
    'the packaged desktop smoke must run with the Chromium sandbox enabled',
  );
  assert(appState.packaged, 'smoke must exercise a packaged Electron app');
  const deadline = Date.now() + 45_000;
  do {
    for (const page of desktop.windows()) {
      if (!page.url().startsWith('app://renderer/') || /(?:overlay|popup)\.html/.test(page.url()))
        continue;
      if (
        await page
          .evaluate(() => typeof window.electronAPI?.invoke === 'function')
          .catch(() => false)
      ) {
        page.on('pageerror', (error) => {
          if (error.stack?.includes('app://panabot/')) {
            guestPageErrors.push(error.message);
            console.error('Embedded renderer exception', error.stack);
          }
        });
        page.on('console', (entry) => {
          if (
            entry.type() === 'error' &&
            (entry.location().url.startsWith('app://panabot/') ||
              entry.text().includes('sandboxed'))
          ) {
            console.error('Embedded renderer console', entry.text());
          }
        });
        return page;
      }
    }
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(
    'Timed out opening the app-origin renderer. Windows: ' +
      desktop
        .windows()
        .map((p) => p.url())
        .join(', '),
  );
}

async function close() {
  if (desktop) await desktop.close();
  desktop = undefined;
}

const invoke = (page, name, args) =>
  page.evaluate(
    ([method, data]) => window.electronAPI.invoke('panabot.' + method, data),
    [name, args],
  );
const getDictationStatus = (page, scope) =>
  page.evaluate(
    (scope) => window.electronAPI.invoke('panabotDevice.dictationStatus', { scope }),
    scope,
  );
const log = (stage) => console.info('PanaBot packaged smoke:', stage);

const frameSelector = 'iframe[title="PanaBot"]';

async function workspace(page) {
  const element = page.locator(frameSelector);
  await expect(element).toBeVisible({ timeout: 15_000 });
  await expect(element).toHaveAttribute('src', 'app://panabot/');
  const guest = page.frameLocator(frameSelector);
  await expect(guest.locator('nav.window-rail')).toBeVisible({ timeout: 15_000 });
  const environment = await guest.locator('html').evaluate(() => ({
    href: location.href,
    native: typeof window.electronAPI,
    node: typeof window.require,
    origin: location.origin,
  }));
  assert.deepEqual(environment, {
    href: 'app://panabot/',
    native: 'undefined',
    node: 'undefined',
    origin: 'app://panabot',
  });
  return guest;
}

const composer = (guest) =>
  guest.locator('.composer-editor-surface[contenteditable="true"]:visible');
const messages = (guest) => guest.locator('section.conversation-scroll.agent-thread-scroll');
const modelPickerSurface = (guest, page = 'main') =>
  guest.locator(`[data-panabot-model-menu="${page}"]`);
const workspaceToolbar = (guest) => guest.locator('header.panabot-workspace-toolbar');

async function selectWorkspaceWallet(guest, walletName, keyboard = false) {
  const wallet = workspaceToolbar(guest).getByRole('button', { name: /^Wallet,/ });
  if (keyboard) await wallet.press('ArrowDown');
  else await wallet.click();
  const option = guest
    .getByRole('menu', { name: /^Wallet,/ })
    .getByRole('menuitemradio', { name: walletName, exact: true });
  await activateWalletOption(option, keyboard);
  await expect(wallet).toHaveAccessibleName('Wallet, ' + walletName);
}

async function activateWalletOption(option, keyboard = false) {
  // Wallet changes replace the scoped iframe. Send the actual window input
  // before its old execution context is destroyed.
  await expect(option).toBeVisible();
  if (keyboard) await option.focus();
  await option.evaluate((item, keyboard) => {
    setTimeout(() => {
      if (keyboard) {
        item.dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }),
        );
      } else {
        item.click();
      }
    }, 0);
  }, keyboard);
}

async function holdWorkspaceState(page, organizationId) {
  // Keep the destination frame's real transport and hold its first workspace state.
  // This exposes the gap after connection and before the new scope and theme paint.
  return page.evaluateHandle((organizationId) => {
    const post = MessagePort.prototype.postMessage;
    const pending = [];
    MessagePort.prototype.postMessage = function (message, ...args) {
      if (message?.type === 'state' && message.state?.wallet?.organizationId === organizationId) {
        pending.push(() => post.call(this, message, ...args));
        return;
      }
      post.call(this, message, ...args);
    };
    return {
      pending: () => pending.length,
      release(deliver) {
        MessagePort.prototype.postMessage = post;
        for (const send of pending.splice(0)) {
          if (deliver) send();
        }
      },
    };
  }, organizationId);
}

async function verifyWalletSwitchLoading(page, guest) {
  const frame = page.locator(frameSelector);
  const loading = page.locator('[data-panabot-workspace-status="loading"]');
  const failed = page.locator('[data-panabot-workspace-status="error"]');
  for (const { organizationId, locale, dark, retry, choice, status, label } of [
    {
      choice: organizationName,
      dark: false,
      label: 'Wallet',
      locale: 'en-US',
      organizationId: 'personal',
      retry: true,
      status: 'Opening workspace “' + organizationName + '”…',
    },
    {
      choice: 'شخصی',
      dark: true,
      label: 'کیف پول',
      locale: 'fa-IR',
      organizationId: null,
      retry: false,
      status: 'در حال باز کردن فضای کاری «شخصی»…',
    },
  ]) {
    const theme = dark ? 'dark' : 'light';
    await changeLocale(page, guest, locale);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const wallet = workspaceToolbar(guest).getByRole('button', {
      name: new RegExp('^' + label + ','),
    });
    const original = await frame.elementHandle();
    const held = await holdWorkspaceState(page, organizationId);
    try {
      await wallet.press('ArrowDown');
      await activateWalletOption(
        guest.getByRole('menuitemradio', { name: choice, exact: true }),
        true,
      );
      await expect.poll(() => held.evaluate((state) => state.pending())).toBeGreaterThan(0);
      await expect(loading.getByRole('status')).toHaveText(status);
      const backIcon = loading.getByRole('button', { name: /Back to PanaChat|بازگشت به پاناچت/ });
      await expect
        .poll(() =>
          backIcon.locator('svg').evaluate((icon) => {
            const mirrored = icon.getScreenCTM().a < 0;
            return icon.classList.contains('lucide-arrow-left') ? mirrored : !mirrored;
          }),
        )
        .toBe(locale === 'fa-IR');
      await expect(frame).toHaveAttribute('inert', '');
      await expect(frame).toHaveCSS('opacity', '0');
      assert(!(await original.evaluate((element) => element.isConnected)));
      const layer = await loading.evaluate((node, selector) => {
        const color = getComputedStyle(node).backgroundColor;
        const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
        return {
          dark: color
            .match(/\d+/g)
            ?.slice(0, 3)
            .every((value) => Number(value) < 128),
          covered: node.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
          opaque: color.startsWith('rgb('),
        };
      }, frameSelector);
      assert.deepEqual(layer, { covered: true, dark, opaque: true });
      await saveScreenshot(page, dark ? 'wallet-switch-dark-fa.png' : 'wallet-switch-light-en.png');
      if (retry) {
        await expect(failed.getByRole('alert')).toContainText('Could not refresh this workspace.', {
          timeout: 15_000,
        });
        await expect(loading).toBeHidden();
        await expect(failed.getByRole('button', { name: 'Back to PanaChat' })).toBeVisible();
        await expect(frame).toHaveCSS('opacity', '0');
        await held.evaluate((state) => state.release(false));
        await failed.getByRole('button', { name: 'Try again', exact: true }).click();
      } else {
        await held.evaluate((state) => state.release(true));
      }
      await expect(wallet).toHaveAccessibleName(label + ', ' + choice);
      await expect(wallet).toBeFocused();
      await expect(frame).not.toHaveAttribute('inert');
      await expect(frame).toHaveCSS('opacity', '1');
      await expect(guest.locator('html')).toHaveAttribute('data-openbot-color-scheme', theme);
      await expect(loading).toBeHidden();
      await expect(failed).toBeHidden();
    } finally {
      await held.evaluate((state) => state.release(false));
      await held.dispose();
    }
  }
  await changeLocale(page, guest, 'en-US');
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  log(
    'wallet changes kept a themed loader over the new frame, timed out safely, and restored focus',
  );
}

async function createBot(guest) {
  await guest.getByRole('main').getByRole('button', { name: 'New agent', exact: true }).click();
  const form = guest.getByRole('dialog');
  await form.locator('input[name="name"]').fill(botName);
  await form.locator('textarea[name="instructions"]').fill(instructions);
  const model = form.getByRole('button', { name: /^Model, GLM Flash, Default$/i });
  await expect(model).toBeVisible();
  await model.click();
  const menu = modelPickerSurface(guest);
  const additional = modelPickerSurface(guest, 'more');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitemradio', { name: /^GLM Flash/i })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(
    menu.getByRole('menuitemradio', { name: /Legacy router|Private Model/ }),
  ).toHaveCount(0);
  await menu.getByRole('menuitem', { name: /Reasoning effort/ }).click();
  await modelPickerSurface(guest, 'effort')
    .getByRole('menuitemradio', { name: /^Medium/ })
    .click();
  const selectedModel = form.locator('.panabot-model-trigger');
  await expect(selectedModel).toHaveAccessibleName(/^Model, GLM Flash, Medium$/i);
  const review = form.getByRole('region', { name: 'Selected model', exact: true });
  await expect(review.getByText('Effort set to Medium', { exact: true })).toBeVisible();

  await selectedModel.click();
  await menu.getByRole('menuitem', { name: 'More models' }).press('ArrowRight');
  const additionalModel = additional.getByRole('menuitemradio', { name: 'Gemini Fixture' });
  await expect(additionalModel).toBeVisible();
  await additionalModel.press('ArrowLeft');
  await expect(additional).toBeHidden();
  await menu.getByRole('menuitemradio', { name: /PanaChat Standard/ }).click();
  await expect(menu).toBeHidden();
  await expect(form.getByRole('button', { name: /Model, PanaChat Standard/ })).toBeVisible();
  await expect(review.getByText('128K tokens', { exact: true })).toBeVisible();
  await expect(review.getByText('$1.25', { exact: true })).toBeVisible();
  await expect(review.getByText('$2.50', { exact: true })).toBeVisible();
  await expect(review.getByText('Catalog rates per million tokens', { exact: true })).toBeVisible();
  await expect(review.getByText(/^Switched from GLM Flash$/i)).toBeVisible();
  await selectedModel.click();
  await menu.getByRole('menuitemradio', { name: /^GLM Flash/i }).click();
  await expect(selectedModel).toHaveAccessibleName(/^Model, GLM Flash, Medium$/i);
  await form.locator('button[type="submit"]').click();
  await expect(guest.locator('header.conversation-header .conversation-agent-name')).toHaveText(
    botName,
  );
  await withAgentList(guest, (list) =>
    expect(list.getByText(botName, { exact: true })).toBeVisible(),
  );
  await checkEmptyComposer(guest, 'What would you like to work on?', instructions);
  await expect(composer(guest)).toBeEditable();
}

async function renderedPortrait(container) {
  const canvas = container.locator('canvas[data-bot-avatar]').first();
  await expect(canvas).toBeInViewport();
  await expect
    .poll(
      () =>
        canvas.evaluate((node) => {
          const pixels = node.getContext('2d').getImageData(0, 0, node.width, node.height).data;
          return pixels.some((value, index) => index % 4 === 3 && value > 128);
        }),
      { message: 'The supplied avatar must paint visible pixels' },
    )
    .toBe(true);
  return canvas.getAttribute('data-bot-avatar');
}

const compactAvatarAppearance = {
  background: 'rgba(0, 0, 0, 0)',
  centered: true,
  contained: true,
};

async function compactAvatarLayout(row) {
  return row.evaluate((button) => {
    const sidebar = button.closest('#agent-sidebar').getBoundingClientRect();
    const list = button.closest('.agent-list').getBoundingClientRect();
    const canvas = button.querySelector('canvas[data-bot-avatar]');
    const face = canvas.getBoundingClientRect();
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    // The animation canvas intentionally adds transparent padding around the artwork.
    let first = width;
    let last = -1;
    for (let alpha = 3; alpha < pixels.length; alpha += 4) {
      if (pixels[alpha] <= 128) continue;
      const x = ((alpha - 3) / 4) % width;
      first = Math.min(first, x);
      last = Math.max(last, x);
    }
    const paintedLeft = face.left + (first * face.width) / width;
    const paintedRight = face.left + ((last + 1) * face.width) / width;
    return {
      background: getComputedStyle(button).backgroundColor,
      centered: Math.abs(face.left + face.width / 2 - sidebar.left - sidebar.width / 2) <= 2,
      contained: last >= 0 && paintedLeft >= list.left - 1 && paintedRight <= list.right + 1,
    };
  });
}

async function verifySidebarLayout(page, guest) {
  await checkWorkspaceChrome(page);
  await expect(guest.locator('.panabot-embed')).toHaveAttribute('data-navigation', 'sidebar');
  const sidebar = guest.locator('#agent-sidebar');
  const row = sidebar.locator('.agent-row[aria-pressed="true"]').first();
  const content = guest.locator('.panabot-workspace-content');
  const width = (await content.boundingBox()).width;
  await setSidebarCompact(guest, true);
  await expect.poll(async () => (await content.boundingBox()).width).toBeGreaterThan(width + 100);
  await row.hover();
  await renderedPortrait(row);
  await saveScreenshot(page, 'panabot-collapsed-en.png');
  await expect
    .poll(async () => ({
      avatar: await compactAvatarLayout(row),
      focusButtonCount: await page.getByTestId('panabot-focus-toggle').count(),
    }))
    .toEqual({ avatar: compactAvatarAppearance, focusButtonCount: 0 });
  await setSidebarCompact(guest, false);
  await expect(row.getByText(botName, { exact: true })).toBeVisible();
  await expect.poll(async () => (await content.boundingBox()).width).toBeLessThan(width + 4);
}

async function verifySplitPicker(
  page,
  guest,
  { label, modelLabel, personal, locale = 'en-US', compact = false },
) {
  const rtl = locale === 'fa-IR';
  const header = workspaceToolbar(guest);
  const model = header.getByRole('button', { name: new RegExp('^' + modelLabel + ',') });
  const wallet = header.getByRole('button', { name: label + ', ' + personal });
  await expect(model).toBeInViewport();
  await expect(wallet).toBeInViewport();
  const modelBox = await model.boundingBox();
  const walletBox = await wallet.boundingBox();
  for (const button of [model, wallet]) {
    await expect(button).toHaveCSS('font-size', '12px');
  }
  assert.ok(modelBox.height >= 32 && walletBox.height >= 32, 'Both controls need a usable target');
  assert.ok(
    Math.abs(
      rtl ? walletBox.x + walletBox.width - modelBox.x : modelBox.x + modelBox.width - walletBox.x,
    ) <= 1,
    'The model and wallet buttons should share one pill boundary',
  );
  for (const button of [model, wallet]) {
    const label = await button.getAttribute('aria-label');
    await expect
      .poll(
        () =>
          button.evaluate((node) => {
            const style = getComputedStyle(node);
            const widths = [...node.children]
              .filter((child) => getComputedStyle(child).display !== 'none')
              .map((child) => child.getBoundingClientRect().width);
            const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
            const borders = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
            const gaps = (widths.length - 1) * parseFloat(style.columnGap);
            return (
              node.getBoundingClientRect().width -
              widths.reduce((sum, width) => sum + width, 0) -
              padding -
              borders -
              gaps
            );
          }),
        { message: `No unused inline space in ${label}` },
      )
      .toBeLessThan(6);
    await expect
      .poll(
        () =>
          button.evaluate((node) => {
            const label = [...node.querySelectorAll('bdi')].find(
              (part) => !part.closest('[aria-hidden]'),
            );
            return !!label && label.clientWidth > 0 && label.scrollWidth <= label.clientWidth + 1;
          }),
        { message: `The selected label fits in the split picker: ${label}` },
      )
      .toBe(true);
  }
  await model.click();
  await expect(modelPickerSurface(guest)).toBeVisible();
  await wallet.click();
  const menu = guest.getByRole('menu', { name: label + ', ' + personal, exact: true });
  await expect(menu).toBeVisible();
  await expect(modelPickerSurface(guest)).toBeHidden();
  await expect(menu.getByRole('menuitemradio', { name: personal })).toBeChecked();
  await expect(menu.getByRole('menuitemradio', { name: 'Demo organization' })).toBeVisible();
  const format = new Intl.NumberFormat(locale);
  await expectWalletAmount(wallet, format.format(12345), { locale });
  await expectWalletAmount(
    menu.getByRole('menuitemradio', { name: personal }),
    format.format(12345),
    { locale },
  );
  await expectWalletAmount(
    menu.getByRole('menuitemradio', { name: 'Demo organization' }),
    format.format(6789),
    { locale },
  );
  await expect(menu).toBeInViewport({ ratio: 0.98 });
  await saveScreenshot(
    page,
    compact ? 'wallet-picker-compact-fa.png' : 'wallet-picker-' + locale.slice(0, 2) + '.png',
  );
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(wallet).toBeFocused();
}

async function expectWalletAmount(wallet, amount, { locale = 'en-US', fits = true } = {}) {
  const figure = wallet.locator('[data-wallet-balance]');
  const digits = figure.locator('span');
  await expect(digits).toHaveText(amount);
  await expect(figure).toHaveAttribute('title', amount);
  await expect(figure).toHaveAttribute('dir', 'ltr');
  await expect
    .poll(async () => (await wallet.getAttribute('aria-description'))?.startsWith(amount + ' π'))
    .toBe(true);
  await expect(digits).toHaveCSS('font-size', '12px');
  await expect(digits).toHaveCSS('font-weight', '500');
  const persian = locale === 'fa-IR';
  await expect(digits).toHaveCSS(
    'font-variant-numeric',
    persian ? 'proportional-nums' : 'tabular-nums',
  );
  await expect
    .poll(() =>
      digits.evaluate(
        (node, family) => {
          const style = getComputedStyle(node);
          return (
            style.fontFamily.includes(family) &&
            Array.from(document.fonts).some(
              (font) => font.family === family && font.status === 'loaded',
            )
          );
        },
        persian ? 'Vazirmatn' : 'Inter Variable',
      ),
    )
    .toBe(true);
  if (fits)
    await expect
      .poll(() =>
        digits.evaluate((node) => node.clientWidth > 0 && node.scrollWidth <= node.clientWidth + 1),
      )
      .toBe(true);
  const token = wallet.locator('img[src="./assets/pi-token.webp"]');
  await expect(token).toBeVisible();
  await expect
    .poll(() => token.evaluate((image) => image.complete && image.naturalWidth > 0))
    .toBe(true);
  const name = wallet.locator('[data-wallet-name]');
  await expect(name).toBeVisible();
  const [label, icon] = await Promise.all([name.boundingBox(), token.boundingBox()]);
  assert(Math.abs(label.y + label.height / 2 - icon.y - icon.height / 2) < 5);
}

async function verifyWalletBalanceEdges(page, guest) {
  const previous = await setWindowSize(desktop, { height: 850, width: 900, zoom: 2.25 });
  const wallet = workspaceToolbar(guest).getByRole('button', { name: 'Wallet, Personal' });
  const menu = guest.locator('.panabot-wallet-menu');
  const personal = menu.getByRole('menuitemradio', { name: 'Personal', exact: true });
  const organization = menu.getByRole('menuitemradio', { name: organizationName, exact: true });
  const dismiss = async () => {
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(wallet).toBeFocused();
  };
  try {
    await expect.poll(() => guest.locator('html').evaluate(() => innerWidth)).toBeLessThan(460);
    personalPi = '1234567890.125';
    organizationPi = 'not-a-balance';
    await wallet.press('Space');
    await expect(personal).toBeChecked();
    await expectWalletAmount(personal, '1,234,567,890.125');
    await expectWalletAmount(wallet, '1,234,567,890.125', { fits: false });
    await expect(organization).toHaveAttribute('aria-description', 'Balance unavailable');
    await expect(organization.locator('[data-wallet-balance]')).toHaveCount(0);
    await expect(menu).toBeInViewport();
    await dismiss();

    walletReadsUnavailable = true;
    const rejectedBefore = rejectedWalletReads;
    await wallet.press('ArrowDown');
    await expect.poll(() => rejectedWalletReads).toBeGreaterThan(rejectedBefore);
    await expectWalletAmount(personal, '1,234,567,890.125');
    await dismiss();

    walletReadsUnavailable = false;
    personalPi = '12345';
    organizationPi = '0';
    await wallet.press('Space');
    await expectWalletAmount(organization, '0');
    await expectWalletAmount(wallet, '12,345');
    await dismiss();
    organizationPi = '6789';
    await wallet.click();
    await expectWalletAmount(organization, '6,789');
    await expect(personal).toBeChecked();
    await dismiss();
  } finally {
    personalPi = '12345';
    organizationPi = '6789';
    walletReadsUnavailable = false;
    await setWindowSize(desktop, previous);
  }
  log(
    'wallet typography retained exact values through narrow layout, unavailable balance and reconnect',
  );
}

async function verifyPersianModelFigures(guest) {
  await guest.locator('#agent-sidebar .sidebar-new-button').click();
  await guest.getByRole('menuitem', { name: 'ایجنت جدید', exact: true }).click();
  const form = guest.getByRole('dialog');
  await form.locator('.panabot-model-trigger').click();
  await modelPickerSurface(guest)
    .getByRole('menuitemradio', { name: /PanaChat Standard/ })
    .click();
  const review = form.getByRole('region', { name: 'مدل انتخاب‌شده', exact: true });
  const rate = new Intl.NumberFormat('fa-IR', { currency: 'USD', style: 'currency' }).format(1.25);
  const inputPrice = review.locator('dd').filter({ hasText: rate });
  await expect(inputPrice).toBeVisible();
  await expect(inputPrice).toHaveCSS('font-variant-numeric', 'proportional-nums');
  await form.getByRole('button', { name: 'انصراف', exact: true }).click();
  await expect(form).toBeHidden();
}

async function verifyRailTitles(page, guest, rtl) {
  const rail = guest.locator('nav.window-rail');
  const items = rail.locator('.window-rail-group').first().locator('button.window-rail-button');
  const content = guest.locator('.panabot-workspace-content');
  const width = () => rail.evaluate((node) => node.getBoundingClientRect().width);
  const title = items.first().locator('.window-rail-label');
  await composer(guest).hover();
  await expect.poll(width).toBeLessThan(55);
  await expect(title).toBeHidden();
  const sidebarIcon = await items.first().locator('svg').boundingBox();
  const initial = await content.boundingBox();
  await items.first().hover();
  await expect.poll(width).toBeGreaterThan(150);
  for (const button of await items.all()) {
    const label = button.locator('.window-rail-label');
    await expect(label).toBeVisible();
    await expect(label).toHaveText(await button.getAttribute('aria-label'));
    const [icon, text] = await Promise.all([
      button.locator('svg').boundingBox(),
      label.boundingBox(),
    ]);
    assert(rtl ? text.x + text.width <= icon.x : text.x >= icon.x + icon.width);
  }
  assert.equal((await items.first().locator('svg').boundingBox()).x, sidebarIcon.x);
  const roster = guest.locator('#agent-sidebar');
  const besideRoster = async () => {
    const [navigation, agents, main] = await Promise.all(
      [rail, roster, content].map((column) => column.boundingBox()),
    );
    return rtl
      ? Math.abs(navigation.x - agents.x - agents.width) <= 1 &&
          Math.abs(agents.x - main.x - main.width) <= 1
      : Math.abs(navigation.x + navigation.width - agents.x) <= 1 &&
          Math.abs(agents.x + agents.width - main.x) <= 1;
  };
  const profileIsReachable = () =>
    roster
      .locator('.agent-row[aria-pressed="true"]')
      .first()
      .evaluate((button) => {
        const { x, y, width, height } = button
          .querySelector('canvas[data-bot-avatar]')
          .getBoundingClientRect();
        return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      });
  await expect.poll(besideRoster).toBe(true);
  await expect.poll(profileIsReachable).toBe(true);
  assert((await content.boundingBox()).width < initial.width - 100);
  await saveScreenshot(page, rtl ? 'rail-title-fa.png' : 'rail-title-en.png');
  await composer(guest).hover();
  await expect.poll(width).toBeLessThan(55);
  await expect(title).toBeHidden();
  await items.first().focus();
  await items.first().press('Tab');
  await expect(items.nth(1)).toBeFocused();
  await expect(title).toBeVisible();
  await composer(guest).click();
  await expect(title).toBeHidden();

  await setSidebarCompact(guest, true);
  await items.first().hover();
  await expect.poll(width).toBeGreaterThan(150);
  await expect.poll(besideRoster).toBe(true);
  await expect.poll(profileIsReachable).toBe(true);
  await composer(guest).hover();
  await expect.poll(width).toBeLessThan(55);
  await setSidebarCompact(guest, false);
}

async function verifyWalletPayment(page, guest, scope) {
  const prompt = walletPaymentPrompt;
  const organizationScope = { ...scope, organizationId: 'personal' };
  const header = workspaceToolbar(guest);
  const wallet = header.getByRole('button', { name: /^Wallet,/ });
  const personalDraft = 'Draft for the personal workspace only';
  await composer(guest).fill(personalDraft);
  await selectWorkspaceWallet(guest, organizationName, true);
  await expect(wallet).toBeFocused();
  const menu = guest.getByRole('menu', { name: /^Wallet,/ });
  await expect(composer(guest)).toHaveCount(0);
  await expect(guest.getByRole('heading', { name: 'Create your first agent' })).toBeVisible();
  await navigateSection(guest, 'usage');
  await expect(guest.getByText('No usage recorded in this range.')).toBeVisible();
  await guest
    .locator('nav.window-rail')
    .getByRole('button', { name: 'Agents', exact: true })
    .click();
  const model = header.getByRole('button', { name: /^Model,/ });
  await model.click();
  const choices = modelPickerSurface(guest);
  await expect(choices.getByRole('menuitemradio')).toHaveCount(2);
  await choices.getByRole('menuitemradio', { name: /^PanaChat Standard/ }).click();
  await expect(model).toContainText('PanaChat Standard');
  await guest.getByRole('main').getByRole('button', { name: 'New agent', exact: true }).click();
  const form = guest.getByRole('dialog');
  await form.locator('input[name="name"]').fill('Organization reader');
  await expect(form.getByRole('button', { name: /^Model, PanaChat Standard/ })).toBeVisible();
  await form.locator('button[type="submit"]').click();
  await expect(guest.locator('.conversation-agent-name')).toHaveText('Organization reader');
  await expect(composer(guest)).toHaveText('');
  await submitPrompt(guest, prompt);
  await expect(messages(guest).getByText(partialReply, { exact: true })).toBeVisible();
  assert.equal(typeof finishWalletReply, 'function');
  finishWalletReply();
  const run = await terminalRun(page, organizationScope, prompt);
  assert.equal(run.result, report);
  await expect(messages(guest).getByText(report, { exact: true })).toBeVisible();
  await expect(guest.locator('.panabot-run-notice')).toHaveCount(0);
  log('the streamed organization chat reply stayed visible when the gateway ended with usage only');
  assert.equal(run.requests.at(-1)?.organizationId, 'personal');
  assert.equal(run.model, paidModel);
  assert.deepEqual(calls.at(-1)?.aicoBilling, {
    organizationId: 'personal',
    source: 'organization',
  });
  // The gateway deliberately keeps returning the old balance until the
  // desktop has already shown the deduction reported by the chat stream.
  await expect(wallet).toContainText('6,721');
  await expect(wallet).toHaveAttribute('aria-description', /Updating balance/);
  await wallet.click();
  const organization = menu.getByRole('menuitemradio', { name: organizationName, exact: true });
  await expect(organization.getByText('Updating balance…', { exact: true })).toBeVisible();
  await expectWalletAmount(organization, '6,721');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  organizationPi = '6720';
  await expect(wallet).toHaveAttribute('aria-description', '6,720 π', { timeout: 12_000 });
  await verifyUsageReport(page, guest, 'Organization reader', '8', 'organization');
  await verifyConnectorNavigation(page, guest, false);
  await verifyWorkflowRecovery(page, guest, organizationScope);
  await verifyWorkflowQuestionAndStop(page, guest, organizationScope);
  await expect(wallet).toHaveAccessibleName('Wallet, ' + organizationName);
  await wallet.click();
  await expect(organization).toBeChecked();
  await expectWalletAmount(organization, '6,720');
  await expectWalletAmount(menu.getByRole('menuitemradio', { name: 'Personal' }), '12,345');
  await activateWalletOption(menu.getByRole('menuitemradio', { name: 'Personal' }));
  await expect(wallet).toHaveAccessibleName('Wallet, Personal');
  await expect(guest.locator('.conversation-agent-name')).toHaveText(botName);
  await expect(composer(guest)).toHaveText(personalDraft);
  await expect(messages(guest).getByText(prompt, { exact: true })).toHaveCount(0);
  await expect(model).toContainText(/GLM Flash/i);
  assert(!(await invoke(page, 'snapshot', { scope })).runs.some((item) => item.id === run.id));
  await verifyUsageReport(page, guest, botName, '739', 'personal');
  await navigateSection(guest, 'agents');
  await expect(composer(guest)).toHaveText(personalDraft);
  await verifyConnectorNavigation(page, guest, true);
  await expect(composer(guest)).toHaveText(personalDraft);
  log(
    'switching wallets isolated agents, drafts and usage, filtered the models and charged the active organization',
  );
}

async function verifyUsageReport(page, guest, bot, tokens, name) {
  const rail = guest.locator('nav.window-rail');
  await expect(rail.getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
  await navigateSection(guest, 'usage');
  const usage = guest.locator('[data-panabot-section="usage"]');
  await expect(usage.getByRole('heading', { name: 'Usage', exact: true })).toBeVisible();
  await expect(usage.getByRole('region', { name: 'Usage summary' })).toBeVisible();
  const summary = usage.getByRole('region', { name: 'Usage summary' });
  if (name === 'personal') {
    await expect(summary.locator('.agent-usage-hero [aria-hidden="true"]')).toHaveText('$0.000008');
    await expect(
      usage.getByRole('status').filter({ hasText: /^Cost is recorded for 2 of \d+ requests\.$/ }),
    ).toBeVisible();
  } else {
    await expect(summary.locator('.agent-usage-hero [aria-hidden="true"]')).toHaveText('$0.00001');
  }
  const metric = usage.getByRole('button', { name: /^Usage metric/ });
  await metric.click();
  await guest.getByRole('option', { name: 'Tokens', exact: true }).click();
  const period = usage.getByRole('button', { name: /^Usage period/ });
  await period.click();
  await guest.getByRole('option', { name: '7 days', exact: true }).click();
  const agents = usage.getByRole('button', { name: /^Usage agents/ });
  await agents.click();
  await guest.getByRole('option', { name: bot, exact: true }).click();
  await expect(summary.locator('.agent-usage-hero [aria-hidden="true"]')).toHaveText(tokens);
  await expect(usage.getByRole('button', { name: 'Refresh usage' })).toBeEnabled();
  await usage.getByRole('button', { name: 'Refresh usage' }).click();
  await expect(summary.locator('.agent-usage-hero [aria-hidden="true"]')).toHaveText(tokens);
  await expect(workspaceToolbar(guest).getByRole('button', { name: /^Wallet,/ })).toBeVisible();
  await saveScreenshot(page, 'usage-' + name + '.png');
  await usage.getByRole('button', { name: 'View daily data' }).click();
  await expect(usage.getByRole('table', { name: 'Daily usage and cost' })).toBeFocused();
  await expect(
    usage.getByRole('table', { name: 'Daily usage and cost' }).getByRole('row'),
  ).toHaveCount(8);
  log('OpenBot usage controls, scoped metering and daily table verified for ' + name);
}

async function verifyUsageWithoutCost(page, guest) {
  const usage = guest.locator('[data-panabot-section="usage"]');
  const summary = usage.getByRole('region', { name: 'Usage summary' });
  const amount = summary.locator('.agent-usage-hero [aria-hidden="true"]');
  const metric = usage.getByRole('button', { name: /^Usage metric/ });
  const notice = 'The dollar amount for this period is unavailable.';

  await changeLocale(page, guest, 'fa-IR');
  await navigateSection(guest, 'usage', 'fa-IR');
  const persianMetric = usage.getByRole('button', { name: /^معیار مصرف/ });
  const persianNotice = 'مبلغ دلاری این بازه در دسترس نیست.';
  await expect(persianMetric).toHaveText('توکن');
  await persianMetric.click();
  const dollars = guest.getByRole('option', { name: 'دلاری', exact: true });
  await expect(dollars).toBeVisible();
  await dollars.click();
  await expect(persianMetric).toHaveText('دلاری');
  await expect(usage.getByRole('status')).toHaveText(persianNotice);
  await usage.getByRole('button', { name: 'نمایش مصرف توکن', exact: true }).press('Enter');
  await expect(persianMetric).toHaveText('توکن');
  const persianTotal = usage.locator('.agent-usage-hero [aria-hidden="true"]');
  await expect(persianTotal).toHaveText('۷۰۲');
  await expect(persianTotal).toHaveCSS('font-variant-numeric', 'proportional-nums');
  await expect(
    usage.getByRole('region', { name: 'خلاصهٔ مصرف' }).getByText(/هزینه نامشخص/),
  ).toBeVisible();
  await saveScreenshot(page, 'usage-702-fa.png');
  await navigateSection(guest, 'agents', 'fa-IR');

  await changeLocale(page, guest, 'en-US');
  await navigateSection(guest, 'usage');
  await expect(amount).toHaveText('702');
  await expect(amount).toHaveCSS('font-variant-numeric', 'tabular-nums');
  await expect(metric).toHaveText('Tokens');
  await expect(usage.getByRole('status')).toHaveText(notice);
  await metric.click();
  await guest.getByRole('option', { name: 'USD', exact: true }).click();
  await expect(summary).toHaveCount(0);
  await expect(usage.getByRole('status')).toHaveText(notice);
  await usage.getByRole('button', { name: 'View token usage' }).press('Enter');
  await expect(amount).toHaveText('702');
  await expect(metric).toBeFocused();
  await navigateSection(guest, 'agents');
  log('the usage selector names USD and token views correctly in Persian and English');
}

async function verifyUsageWithBillingRecord(page, guest, run) {
  usageStatement = [
    {
      completionTokens: 142,
      costEstimated: false,
      costMicroUsd: '8',
      createdAt: new Date(run.updatedAt).toISOString(),
      id: 'measured-usage-702',
      modelId: defaultModel,
      promptTokens: 560,
      settlementStatus: 'shadow',
      totalTokens: 702,
    },
  ];
  const usage = guest.locator('[data-panabot-section="usage"]');
  const amount = () => usage.locator('.agent-usage-hero [aria-hidden="true"]');
  await navigateSection(guest, 'usage');
  await expect(usage.getByRole('button', { name: /^Usage metric/ })).toHaveText('USD');
  await expect(amount()).toHaveText('$0.000008');
  await expect(usage.getByText('The dollar amount for this period is unavailable.')).toHaveCount(0);
  usageStatement = [];
  await usage.getByRole('button', { name: 'Refresh usage' }).click();
  await expect(amount()).toHaveText('$0.000008');
  await saveScreenshot(page, 'usage-recovered-702.png');

  await changeLocale(page, guest, 'fr-FR');
  const frenchMetric = usage.getByRole('button', { name: /^Mesure de l’utilisation/ });
  await expect(frenchMetric).toHaveText('USD');
  await frenchMetric.click();
  await guest.getByRole('option', { name: 'Jetons', exact: true }).click();
  await expect(amount()).toHaveText('702');
  await navigateSection(guest, 'agents', 'fr-FR');
  await changeLocale(page, guest, 'en-US');
  log('matched the legacy 702-token receipt with its metered USD amount and retained it locally');
}

async function verifyConnectorNavigation(page, guest, fromSettings) {
  const rail = guest.locator('nav.window-rail');
  if (fromSettings) await rail.getByRole('button', { name: 'Settings', exact: true }).click();
  const source = fromSettings ? guest.getByRole('dialog') : rail;
  await source.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.waitForURL('app://renderer/settings/connector');
  await expect(page.getByRole('heading', { name: 'Connectors', exact: true })).toBeVisible();
  const add = page.getByRole('button', { name: 'Add custom connector', exact: true });
  await expect(add).toBeVisible();
  await expect(page.locator(frameSelector)).toBeHidden();
  await page
    .locator('[data-tab-title]:visible')
    .filter({ hasText: /^PanaBot$/ })
    .click();
  await workspace(page);
}

async function verifyPortraitMotion(page, guest) {
  const sidebar = guest.locator('aside#agent-sidebar');
  const row = sidebar.getByRole('button', { name: new RegExp('^' + botName) }).first();
  const portrait = row.locator('canvas[data-bot-avatar]');
  const hero = guest.locator('.agent-chat-empty-avatar canvas[data-bot-avatar]');
  const header = guest.locator('header.conversation-header canvas[data-bot-avatar]');
  const avatars = [portrait, hero, header];
  const frames = async (canvas) => {
    const sample = [];
    for (let i = 0; i < 5; i++) {
      sample.push(await canvas.evaluate((node) => node.toDataURL()));
      await delay(100);
    }
    return new Set(sample).size;
  };

  // Simulate an existing installation that still has the uneven animation cached.
  await guest.locator('html').evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('panabot-portrait-clips-v4');
        open.onerror = () => reject(open.error);
        open.onupgradeneeded = () => {
          open.result
            .createObjectStore('clips', { keyPath: 'key' })
            .createIndex('updatedAt', 'updatedAt');
        };
        open.onsuccess = () => {
          const db = open.result;
          const transaction = db.transaction('clips', 'readwrite');
          transaction.objectStore('clips').put({
            image: new Blob(['legacy portrait'], { type: 'image/webp' }),
            key: 'legacy-stutter-fixture',
            updatedAt: 0,
          });
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => {
            db.close();
            reject(transaction.error);
          };
        };
      }),
  );
  await composer(guest).hover();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(hero).toHaveAttribute('data-avatar-playback', 'loading', { timeout: 1000 });
  const loadingPortrait = hero.locator('xpath=..');
  const position = async () => loadingPortrait.evaluate((node) => getComputedStyle(node).transform);
  const firstPose = await position();
  await expect
    .poll(position, {
      message: 'The portrait must move while its cold clip is still being built',
      timeout: 700,
    })
    .not.toBe(firstPose);
  await expect(hero).toHaveAttribute('data-avatar-playback', 'loading');
  await expect(loadingPortrait.locator('.panabot-portrait-blink[data-ready]')).toHaveCount(1, {
    timeout: 1000,
  });
  for (const canvas of avatars)
    await expect(canvas).toHaveAttribute('data-avatar-playback', 'clip', { timeout: 45_000 });
  const sheets = avatars.map((canvas) => canvas.locator('xpath=following-sibling::img'));
  const url = await sheets[0].getAttribute('src');
  assert(url?.startsWith('blob:'));
  for (const image of sheets.slice(1)) await expect(image).toHaveAttribute('src', url);
  // Check the actual cached clip rather than relying on screenshots to catch short holds.
  await expect
    .poll(
      () =>
        guest.locator('html').evaluate(async () => {
          const name = 'panabot-portrait-clips-v4';
          if (!(await indexedDB.databases()).some((database) => database.name === name))
            return null;
          const image = await new Promise((resolve) => {
            const open = indexedDB.open(name);
            open.onerror = () => resolve(null);
            open.onsuccess = () => {
              const db = open.result;
              const records = db.transaction('clips').objectStore('clips').getAll();
              records.onerror = () => {
                db.close();
                resolve(null);
              };
              records.onsuccess = () => {
                db.close();
                const removedOldClips = records.result.every(
                  ({ key }) => key !== 'legacy-stutter-fixture',
                );
                resolve(removedOldClips ? (records.result[0]?.image ?? null) : null);
              };
            };
          });
          if (!image) return null;
          const view = new DataView(await image.arrayBuffer());
          const durations = new Set();
          for (let offset = 12; offset + 8 <= view.byteLength;) {
            const size = view.getUint32(offset + 4, true);
            if (view.getUint32(offset) === 0x414e4d46 && size >= 16) {
              const timing = offset + 20;
              durations.add(
                view.getUint8(timing) |
                  (view.getUint8(timing + 1) << 8) |
                  (view.getUint8(timing + 2) << 16),
              );
            }
            offset += 8 + size + (size & 1);
          }
          return [...durations].sort((a, b) => a - b);
        }),
      { message: 'The passive WebP must advance at an even 50 ms cadence' },
    )
    .toEqual([50]);
  for (const canvas of avatars) {
    const viewport = canvas.locator('xpath=..');
    const samples = new Set();
    for (let i = 0; i < 4; i++) {
      samples.add((await viewport.screenshot()).toString('base64'));
      await delay(100);
    }
    assert(samples.size > 1, 'a visible portrait did not animate from the shared clip');
  }

  const bounds = await hero.boundingBox();
  const y = bounds.y + bounds.height * 0.55;
  await page.mouse.move(bounds.x + bounds.width * 0.3, y);
  await expect(hero).toHaveAttribute('data-avatar-playback', 'tracking');
  await delay(220);
  const left = await hero.evaluate((node) => node.toDataURL());
  await page.mouse.move(bounds.x + bounds.width * 0.7, y);
  await delay(220);
  const right = await hero.evaluate((node) => node.toDataURL());
  assert.notEqual(left, right, 'the portrait did not redraw as the pointer moved');

  await page.mouse.click(bounds.x + bounds.width * 0.5, y);
  await expect(hero).toHaveAttribute('data-avatar-playback', 'tracking');
  assert((await frames(hero)) > 2, 'the portrait did not animate after a click');
  await composer(guest).hover();
  await expect(hero).toHaveAttribute('data-avatar-playback', 'clip');
  await composer(guest).press('Tab');
  await row.focus();
  await expect(portrait).toHaveAttribute('data-avatar-playback', 'tracking');
  await expect(portrait).toHaveAttribute('data-avatar-playback', 'clip');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const canvas of avatars)
    await expect(canvas).toHaveAttribute('data-avatar-playback', 'still');
  assert.equal(await frames(hero), 1, 'reduced-motion preference did not stop frame changes');
  log(
    'full avatar motion from shared clips, live mouse tracking, click reaction and reduced motion verified',
  );
}

async function verifyRecoveryNotice(page, guest) {
  const notice = guest.locator('.composer-notice[role="status"]');
  const original = await setWindowSize(desktop, { width: 1200, height: 800, zoom: 1 });
  try {
    for (const [locale, retry] of [
      ['en-US', 'Try again'],
      ['fa-IR', 'تلاش مجدد'],
      ['fr-FR', 'Réessayer'],
    ]) {
      await changeLocale(page, guest, locale);
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await expect(guest.locator('html')).toHaveAttribute(
          'data-openbot-color-scheme',
          colorScheme,
        );
        for (const compact of [false, true]) {
          await setWindowSize(desktop, {
            width: compact ? 1000 : 1200,
            height: 800,
            zoom: compact ? 1.5 : 1,
          });
          await expect(notice).toHaveCount(1);
          await expect(notice.getByRole('button', { name: retry, exact: true })).toBeInViewport();
          await expect
            .poll(
              () =>
                notice.evaluate((node) => {
                  const box = node.getBoundingClientRect();
                  return (
                    node.scrollWidth <= node.clientWidth + 2 &&
                    [...node.querySelectorAll('button, span')].every((child) => {
                      const rect = child.getBoundingClientRect();
                      return (
                        rect.left >= box.left - 1 &&
                        rect.right <= box.right + 1 &&
                        rect.top >= box.top - 1 &&
                        rect.bottom <= box.bottom + 1
                      );
                    })
                  );
                }),
              { message: 'Recovery text and actions must fit inside their notice' },
            )
            .toBe(true);
          if (locale === 'fa-IR' && colorScheme === 'dark')
            await saveScreenshot(
              page,
              compact ? 'billing-fa-compact.png' : 'billing-fa-desktop.png',
            );
        }
      }
    }
  } finally {
    await setWindowSize(desktop, original);
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await changeLocale(page, guest, 'en-US');
  }
  log(
    'billing message and both actions remained inside their notice in Persian, English and French at desktop and compact widths in both themes',
  );
}

async function verifyAgentPortraits(page, guest, originalType) {
  await setSidebarCompact(guest, false);
  const list = guest.locator('aside#agent-sidebar');
  const header = guest.locator('header.conversation-header');
  const names = ['پژوهشگر', 'مترجم', 'ویراستار'];
  const types = new Map([[botName, originalType]]);
  for (const name of names) {
    await list.locator('.sidebar-new-button').click();
    await guest.getByRole('menuitem', { name: 'New agent', exact: true }).click();
    const form = guest.getByRole('dialog');
    await form.locator('input[name="name"]').fill(name);
    await form.locator('button[type="submit"]').click();
    await expect(header.locator('.conversation-agent-name')).toHaveText(name);
    types.set(name, await renderedPortrait(header));
  }
  await setSidebarCompact(guest, true);
  for (const [name, type] of types) {
    const row = list.getByRole('button', { name: new RegExp('^' + name) }).first();
    assert.equal(await renderedPortrait(row), type);
    await row.click();
    await expect(header.locator('.conversation-agent-name')).toHaveText(name);
    assert.equal(await renderedPortrait(header), type);
  }
  await setSidebarCompact(guest, false);
  const beforeRename = await renderedPortrait(header);
  await header.getByRole('button', { name: 'View agent settings', exact: true }).click();
  const form = guest.getByRole('dialog');
  await form.locator('input[name="name"]').fill('ویراستار فارسی');
  await form.locator('button[type="submit"]').click();
  await expect(header.locator('.conversation-agent-name')).toHaveText('ویراستار فارسی');
  assert.equal(await renderedPortrait(header), beforeRename);
  await changeLocale(page, guest, 'fa-IR');
  assert.equal(await renderedPortrait(header), beforeRename);
  await saveScreenshot(page, 'agent-portraits.png');
  if (evidenceDir && process.env.PANABOT_MOTION_EVIDENCE === '1') {
    const directory = path.join(evidenceDir, 'motion');
    await mkdir(directory, { recursive: true });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await composer(guest).hover();
    try {
      await expect(list.locator('canvas[data-avatar-playback="clip"]')).toHaveCount(4, {
        timeout: 60_000,
      });
      for (let i = 0; i < 30; i++) {
        await list.screenshot({
          path: path.join(directory, `frame-${String(i).padStart(2, '0')}.png`),
        });
        await delay(200);
      }
    } finally {
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
  }
  await changeLocale(page, guest, 'en-US');
  await header.getByRole('button', { name: 'View agent settings', exact: true }).click();
  await guest
    .getByRole('dialog')
    .getByRole('button', { name: 'Archive agent', exact: true })
    .click();
  await guest
    .locator('nav.window-rail')
    .getByRole('button', { name: 'Settings', exact: true })
    .click();
  await guest
    .getByRole('dialog')
    .getByRole('button', { name: 'Archived agents', exact: true })
    .click();
  await expect(header.locator('canvas[data-bot-avatar]')).toHaveAttribute('data-state', 'sleeping');
  log(
    'four agent portraits painted in their rows and chats; renaming and switching language preserved the selected portrait',
  );
}

async function verifyAgentProfileEditing(page, guest, scope, botId) {
  const original = (await invoke(page, 'snapshot', { scope })).bots.find(({ id }) => id === botId);
  assert(original);
  const profileName = 'پروفایل بادبادک';
  const instructions = 'Review the latest draft and return a concise checklist.';
  const headerFor = (workspace) => workspace.locator('header.conversation-header');
  const openSettings = async (workspace) => {
    const header = headerFor(workspace);
    const mainChat = header.getByRole('button', { name: 'Open main chat', exact: true });
    if (await mainChat.isVisible()) await mainChat.click();
    await header.getByRole('button', { name: 'View agent settings', exact: true }).click();
    const form = workspace.getByRole('dialog', { name: 'Agent settings' });
    await expect(form).toBeVisible();
    await expect(form.locator('.panabot-avatar-editor')).toBeVisible();
    return form;
  };
  const choose = async (workspace, form, label, option) => {
    const trigger = form.getByRole('button', { name: new RegExp(`^${label} `) });
    const previous = await trigger.innerText();
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(trigger).toHaveText(previous);
    await workspace.getByRole('option', { name: option, exact: true }).click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  };
  const preview = (form) => form.locator('.panabot-avatar-preview canvas[data-bot-avatar]');
  await withAgentList(guest, (list) => list.getByText(original.name, { exact: true }).click());
  const originalShape = await renderedPortrait(headerFor(guest));
  const [type, shapeLabel] = originalShape === 'star' ? ['cat', 'Cat'] : ['star', 'Star'];
  let dialog = await openSettings(guest);
  await choose(guest, dialog, 'Shape', shapeLabel);
  await expect(preview(dialog)).toHaveAttribute('data-bot-avatar', type);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();
  assert.equal(await renderedPortrait(headerFor(guest)), originalShape);
  assert.deepEqual(
    (await invoke(page, 'snapshot', { scope })).bots.find(({ id }) => id === botId),
    original,
  );

  const stale = await openSettings(guest);
  const concurrentName = 'Profile updated elsewhere';
  await stale.locator('input[name="name"]').fill('Unsaved edit from the older profile');
  await invoke(page, 'send', {
    command: {
      commandId: randomUUID(),
      expectedRevision: original.revision,
      id: original.id,
      instructions: original.instructions,
      model: original.model,
      name: concurrentName,
      reasoningEffort: original.reasoningEffort,
      type: 'saveBot',
    },
    scope,
  });
  await stale.locator('button[type="submit"]').click();
  const conflict = guest.getByText(/This agent changed while its settings were open/);
  await expect(conflict).toBeVisible();
  await expect(stale.locator('input[name="name"]')).toHaveValue(
    'Unsaved edit from the older profile',
  );
  await stale.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(stale).toBeHidden();

  await expect(headerFor(guest).locator('.conversation-agent-name')).toHaveText(concurrentName);

  dialog = await openSettings(guest);
  await choose(guest, dialog, 'Shape', shapeLabel);
  const [face, faceLabel] =
    (await preview(dialog).getAttribute('data-face')) === 'eyes'
      ? ['mouth', 'Smile']
      : ['eyes', 'Eyes'];
  const [hat, hatLabel] =
    (await preview(dialog).getAttribute('data-hat')) === 'beret'
      ? ['crown', 'Crown']
      : ['beret', 'Beret'];
  const [glasses, glassesLabel] =
    (await preview(dialog).getAttribute('data-glasses')) === 'shades'
      ? ['round', 'Round']
      : ['shades', 'Sunglasses'];
  await choose(guest, dialog, 'Expression', faceLabel);
  await choose(guest, dialog, 'Hat', hatLabel);
  await choose(guest, dialog, 'Glasses', glassesLabel);
  await expect(preview(dialog)).toHaveAttribute('data-hat', hat);
  await expect(preview(dialog)).toHaveAttribute('data-glasses', glasses);
  await dialog.locator('input[name="name"]').fill(profileName);
  await dialog.locator('textarea[name="instructions"]').fill(instructions);
  await expect(conflict).toBeHidden({ timeout: 10_000 });
  const save = dialog.locator('button[type="submit"]');
  const originalWindow = await setWindowSize(desktop, { width: 1000, height: 620, zoom: 1 });
  try {
    await dialog.locator('.panabot-edit-fields').evaluate((node) => {
      node.scrollTop = 0;
    });
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        save.evaluate((button) => {
          const scroller = button.form.querySelector('.panabot-edit-fields');
          const footer = button.parentElement;
          const bounds = button.getBoundingClientRect();
          return (
            scroller.scrollHeight > scroller.clientHeight &&
            scroller.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top + 1 &&
            button.contains(
              document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2),
            )
          );
        }),
      )
      .toBe(true);
    await saveScreenshot(page, 'agent-profile-customizing.png');
  } finally {
    await setWindowSize(desktop, originalWindow);
  }
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(headerFor(guest).locator('.conversation-agent-name')).toHaveText(profileName);
  assert.equal(await renderedPortrait(headerFor(guest)), type);
  await withAgentList(guest, async (list) => assert.equal(await renderedPortrait(list), type));
  const edited = (await invoke(page, 'snapshot', { scope })).bots.find(({ id }) => id === botId);
  assert.deepEqual(edited.portrait, { face, glasses, hat, type });
  assert.equal(edited.instructions, instructions);
  assert.equal(edited.model, original.model);

  await close();
  const restarted = await start();
  const reopened = await openPanaBot(restarted);
  await withAgentList(reopened, (list) => list.getByText(profileName, { exact: true }).click());
  const restored = await openSettings(reopened);
  await expect(preview(restored)).toHaveAttribute('data-bot-avatar', type);
  await expect(preview(restored)).toHaveAttribute('data-face', face);
  await expect(preview(restored)).toHaveAttribute('data-hat', hat);
  await expect(preview(restored)).toHaveAttribute('data-glasses', glasses);
  await expect(restored.locator('textarea[name="instructions"]')).toHaveValue(instructions);
  await restored.getByRole('button', { name: 'Restore automatic avatar', exact: true }).click();
  await expect(preview(restored)).toHaveAttribute('data-bot-avatar', originalShape);
  await restored.locator('input[name="name"]').fill(original.name);
  await restored.locator('textarea[name="instructions"]').fill(original.instructions);
  await restored.locator('button[type="submit"]').press('Enter');
  await expect(restored).toBeHidden();
  const reset = (await invoke(restarted, 'snapshot', { scope })).bots.find(
    ({ id }) => id === botId,
  );
  assert.equal(reset.portrait, undefined);
  assert.equal(reset.name, original.name);
  assert.equal(await renderedPortrait(headerFor(reopened)), originalShape);
  log(
    'agent profile preview, cancellation, four customizations, cold restart and restore all verified',
  );
  return restarted;
}

async function newThread(guest, name) {
  const header = guest.locator('header.conversation-header');
  const direct = header.getByRole('button', { name: 'New thread', exact: true });
  if (await direct.isVisible()) {
    await direct.click();
  } else {
    await header.getByRole('button', { name: /^(All threads|Thread: )/ }).click();
    await guest.getByRole('menuitem', { name: 'New thread', exact: true }).click();
  }
  const form = guest.getByRole('dialog');
  await form.locator('input[name="name"]').fill(name);
  await form.locator('button[type="submit"]').click();
  await expect(form).toBeHidden();
  await expect(header.getByRole('button', { name: 'Open main chat', exact: true })).toBeVisible();
}

async function selectThread(guest, name) {
  const tabs = guest.locator('header.conversation-header');
  const tab = tabs.locator('.agent-threads-tab:visible').filter({ hasText: name });
  if (await tab.isVisible()) {
    await tab.click();
  } else {
    await tabs.getByRole('button', { name: /^(All threads|Thread: )/ }).click();
    await guest.locator('.agent-threads-menu-item:visible').filter({ hasText: name }).click();
  }
  await expect(tabs.getByRole('button', { name: 'Open main chat', exact: true })).toBeVisible();
}

async function submitPrompt(guest, prompt) {
  await composer(guest).click();
  await composer(guest).fill(prompt);
  await expect(composer(guest)).toHaveText(prompt);
  await guest.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(messages(guest).getByText(prompt, { exact: true })).toBeVisible({ timeout: 10_000 });
}

async function terminalRun(page, scope, prompt, status = 'succeeded') {
  let run;
  await expect
    .poll(
      async () => {
        const snapshot = await invoke(page, 'snapshot', { scope });
        run = snapshot.runs.find((candidate) => candidate.prompt === prompt);
        return run?.status;
      },
      { message: 'Expected local run status for ' + prompt, timeout: 20_000 },
    )
    .toBe(status);
  return run;
}

// Electron 45 / V8 Inspector can transiently report "Resulting promise was
// garbage collected." right after startup; retry main-process evaluations.
async function evaluateMain(fn, arg) {
  let result;
  await expect(async () => {
    result = await desktop.evaluate(fn, arg);
  }).toPass({ timeout: 5_000 });
  return result;
}

async function saveScreenshot(page, name) {
  if (!evidenceDir) return;
  await mkdir(evidenceDir, { recursive: true });
  await page.evaluate(
    () => new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready))),
  );
  // Capture the entire native window at the user's zoom. CDP screenshots crop
  // the right and bottom edges to CSS viewport dimensions when zoomed in.
  const png = await evaluateMain(async ({ BrowserWindow }, targetUrl) => {
    const win =
      BrowserWindow.getAllWindows().find(
        (candidate) => !candidate.isDestroyed() && candidate.webContents.getURL() === targetUrl,
      ) ?? BrowserWindow.getAllWindows().find((candidate) => !candidate.isDestroyed());
    if (!win) throw new Error('No active BrowserWindow available for screenshot');
    const image = await win.webContents.capturePage();
    return image.toPNG().toString('base64');
  }, page.url());
  await writeFile(path.join(evidenceDir, name), Buffer.from(png, 'base64'));
}

async function verifyTheme(page, guest) {
  const colors = [];
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
    await expect(guest.locator('html')).toHaveAttribute('data-openbot-color-scheme', colorScheme);
    colors.push(
      await guest
        .locator('nav.window-rail')
        .evaluate((node) => getComputedStyle(node).getPropertyValue('--openbot-bg-sidebar').trim()),
    );
  }
  assert(
    colors[0] && colors[1] && colors[0] !== colors[1],
    'changing the host theme did not change the guest sidebar palette',
  );
}

async function inspectTabTitle(page, label) {
  const title = page
    .locator('[data-tab-title]:visible')
    .filter({ hasText: new RegExp(`^${label}$`) });
  await expect(title.first()).toBeVisible();
  return title.first().evaluate((node) => {
    const label = document.createRange();
    label.selectNodeContents(node);
    const text = label.getBoundingClientRect();
    const bounds = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return {
      direction: style.direction,
      fits: text.left >= bounds.left - 1 && text.right <= bounds.right + 1,
      mask: style.maskImage,
      opacity: style.opacity,
      overflow: style.textOverflow,
    };
  });
}

async function verifyRtlSubmenus(page, guest) {
  await expect.poll(() => guest.locator('html').evaluate(() => innerWidth)).toBeGreaterThan(639);
  const trigger = guest.locator('.panabot-model-trigger');
  await trigger.press('Space');
  const main = modelPickerSurface(guest);
  const effort = main.getByRole('menuitem', { name: /^سطح تفکر/ });
  const more = main.getByRole('menuitem', { name: 'مدل‌های بیشتر', exact: true });
  const back = main.getByRole('menuitem', { name: 'بازگشت به مدل‌ها', exact: true });
  await expect(main).toBeVisible();
  await expect(main).toBeInViewport({ ratio: 0.98 });

  await effort.click();
  await expect(modelPickerSurface(guest, 'effort')).toHaveCount(0);
  const medium = main.getByRole('menuitemradio', { name: /^متوسط/ });
  await expect(medium).toBeVisible();
  await expect(back).toBeVisible();
  await saveScreenshot(page, 'model-picker-rtl-edge-effort.png');
  await medium.press('ArrowRight');
  await expect(effort).toBeFocused();

  await more.press('ArrowLeft');
  await expect(modelPickerSurface(guest, 'more')).toHaveCount(0);
  await expect(main.getByRole('group', { name: 'Google' })).toBeVisible();
  await saveScreenshot(page, 'model-picker-rtl-edge-more.png');
  await back.click();
  await expect(more).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();

  // The agent form uses the same RTL navigation as the conversation picker.
  await guest
    .locator('header.conversation-header')
    .getByRole('button', { name: 'تنظیمات ایجنت', exact: true })
    .click();
  const form = guest.getByRole('dialog');
  await form.locator('.panabot-model-trigger').press('Space');
  await effort.press('ArrowLeft');
  await expect(modelPickerSurface(guest, 'effort')).toHaveCount(0);
  await expect(medium).toBeVisible();
  await medium.press('ArrowRight');
  await expect(effort).toBeFocused();
  await more.press('ArrowLeft');
  await expect(modelPickerSurface(guest, 'more')).toHaveCount(0);
  await expect(main.getByRole('group', { name: 'Google' })).toBeVisible();
  await back.click();
  await expect(more).toBeFocused();
  await page.keyboard.press('Escape');
  if (await form.isVisible()) await form.getByRole('button', { name: 'انصراف' }).click();
}

async function verifyMixedPickerTypography(page, guest) {
  const picker = workspaceToolbar(guest).getByRole('button', { name: /^مدل,/ });
  const menu = modelPickerSurface(guest);
  const difference = (expectedLabel) =>
    picker.evaluate(async (button, text) => {
      await document.fonts.ready;
      const name = [...button.querySelectorAll('[data-model-name]')].find(
        (node) => !node.closest('[aria-hidden]') && node.nextElementSibling?.textContent === text,
      );
      const effort = name?.nextElementSibling;
      if (!effort) return Infinity;
      const canvas = document.createElement('canvas').getContext('2d');
      const center = (label) => {
        const style = getComputedStyle(label);
        canvas.font = [style.fontWeight, style.fontSize, style.fontFamily].join(' ');
        canvas.direction = style.direction;
        const { actualBoundingBoxAscent, actualBoundingBoxDescent } = canvas.measureText(
          label.textContent,
        );
        const marker = document.createElement('span');
        marker.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
        label.append(marker);
        const baseline = marker.getBoundingClientRect().top;
        marker.remove();
        return baseline + (actualBoundingBoxDescent - actualBoundingBoxAscent) / 2;
      };
      return Math.abs(center(name) - center(effort));
    }, expectedLabel);
  for (const text of ['پیش‌فرض', 'زیاد']) {
    await picker.click();
    await menu.getByRole('menuitem', { name: /سطح تفکر/ }).click();
    await menu.getByRole('menuitemradio', { name: new RegExp(`^${text}`) }).click();
    await expect(picker.locator('[data-model-effort]:visible').last()).toHaveText(text);
    await expect
      .poll(() => difference(text), {
        message: `Latin model name is optically aligned with ${text}`,
      })
      .toBeLessThanOrEqual(1.25);
    if (text === 'پیش‌فرض') await saveScreenshot(page, 'model-effort-aligned-fa.png');
  }
  log('the Latin model name and Persian reasoning label aligned optically at desktop size');
}

async function verifyWindowControls(page, locale, direction) {
  await expect(page.locator('html')).toHaveAttribute('dir', direction);
  if (process.platform === 'win32') {
    // The Windows caption buttons are native. Chromium exposes their reserved area.
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const overlay = navigator.windowControlsOverlay;
            const rect = overlay?.getTitlebarAreaRect();
            return {
              visible: overlay?.visible,
              leftAligned: rect && rect.x < 16 && rect.width > innerWidth / 2,
              controlsOnRight:
                rect && rect.height > 0 && (innerWidth - rect.right) * devicePixelRatio >= 90,
            };
          }),
        { message: 'Native Windows caption controls occupy the right edge in ' + locale },
      )
      .toEqual({ visible: true, leftAligned: true, controlsOnRight: true });
    return;
  }
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const cluster = document.querySelector('[data-window-controls]');
          if (!cluster || document.querySelectorAll('[data-window-control]').length !== 3)
            return null;
          const minimize = cluster.querySelector('[data-window-control="minimize"]');
          const maximize = cluster.querySelector('[data-window-control="maximize"]');
          const close = cluster.querySelector('[data-window-control="close"]');
          if (!minimize || !maximize || !close) return null;
          const [min, max, exit] = [minimize, maximize, close].map((control) =>
            control.getBoundingClientRect(),
          );
          return {
            rightEdge: innerWidth - exit.right <= 24 && exit.right <= innerWidth,
            ordered: min.right <= max.left && max.right <= exit.left,
            reachable: [minimize, maximize, close].every((button) => {
              const { x, y, width, height, bottom } = button.getBoundingClientRect();
              return (
                y >= 0 &&
                bottom <= 40 &&
                width > 0 &&
                height > 0 &&
                button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
              );
            }),
          };
        }),
      { message: `Window controls stay on the physical right in ${locale}` },
    )
    .toEqual({ ordered: true, reachable: true, rightEdge: true });
  const labels = {
    'en-US': ['Minimize window', 'Close window'],
    'fa-IR': ['حداقل کردن پنجره', 'بستن پنجره'],
  }[locale];
  if (labels) {
    for (const label of labels) {
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
  }
}

async function verifyLocales(page, guest) {
  for (const [locale, direction, agents, newThread, empty, back] of [
    ['fa-IR', 'rtl', 'ایجنت‌ها', 'گفت‌وگوی جدید', 'چه کاری انجام دهیم؟', 'بازگشت به پاناچت'],
    [
      'fr-FR',
      'ltr',
      'Agents',
      'Nouveau fil',
      'Par quoi souhaitez-vous commencer ?',
      'Retour à PanaChat',
    ],
    ['en-US', 'ltr', 'Agents', 'New thread', 'What would you like to work on?', 'Back to PanaChat'],
  ]) {
    // The same desktop setting is used by Settings > Language and updates every open tab.
    await page.evaluate(
      (locale) => window.electronAPI.invoke('system.updateLocale', locale),
      locale,
    );
    await expect(guest.locator('html')).toHaveAttribute('lang', locale, { timeout: 10_000 });
    await expect(guest.locator('html')).toHaveAttribute('dir', direction);
    await verifyWindowControls(page, locale, direction);
    const backButton = workspaceToolbar(guest).getByRole('button', { name: back, exact: true });
    await expect(backButton).toBeInViewport();
    const pointsRight = () =>
      backButton.locator('svg').evaluate((icon) => {
        const mirrored = icon.getScreenCTM().a < 0;
        return icon.classList.contains('lucide-arrow-left') ? mirrored : !mirrored;
      });
    await expect
      .poll(pointsRight, { message: 'Back arrow points to the reading start' })
      .toBe(direction === 'rtl');
    await expect(
      guest.locator('nav.window-rail').getByRole('button', { name: agents, exact: true }),
    ).toBeVisible();
    await expect(
      guest
        .locator('header.conversation-header')
        .getByRole('button', { name: newThread, exact: true }),
    ).toBeVisible();
    await checkEmptyComposer(guest, empty, instructions);
    const modelLabel = { 'en-US': 'Model', 'fa-IR': 'مدل', 'fr-FR': 'Modèle' }[locale];
    const moreLabel = {
      'en-US': 'More models',
      'fa-IR': 'مدل‌های بیشتر',
      'fr-FR': 'Plus de modèles',
    }[locale];
    const [homeTitle, botTitle, otherProviders] = {
      'en-US': ['Home', 'PanaBot', 'Other providers'],
      'fa-IR': ['خانه', 'پانابات', 'سازندگان دیگر'],
      'fr-FR': ['Accueil', 'PanaBot', 'Autres fournisseurs'],
    }[locale];
    const tabLabels = [homeTitle, botTitle];
    const inspectTitles = () => Promise.all(tabLabels.map((label) => inspectTabTitle(page, label)));
    const tabTitles = await inspectTitles();
    if (direction === 'rtl') {
      try {
        await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await expect(guest.locator('html')).toHaveAttribute('data-openbot-color-scheme', 'dark');
        await verifyWindowControls(page, locale, direction);
        await verifyRailTitles(page, guest, true);
        await verifySplitPicker(page, guest, {
          label: 'کیف پول',
          locale,
          modelLabel,
          personal: 'شخصی',
        });
        tabTitles.push(...(await inspectTitles()));
        await saveScreenshot(page, 'tab-titles-fa-dark.png');
        await verifyRtlSubmenus(page, guest);
        await verifyMixedPickerTypography(page, guest);
        await verifyPersianModelFigures(guest);
      } finally {
        await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
      }
    } else if (locale === 'fr-FR') {
      await verifySplitPicker(page, guest, {
        label: 'Portefeuille',
        locale,
        modelLabel,
        personal: 'Personnel',
      });
    }
    const small =
      locale === 'fa-IR'
        ? await setWindowSize(desktop, { height: 800, width: 1000, zoom: 1.75 })
        : undefined;
    try {
      if (small) {
        await expect.poll(() => guest.locator('html').evaluate(() => innerWidth)).toBeLessThan(620);
        await verifyWindowControls(page, locale, direction);
        await verifySplitPicker(page, guest, {
          compact: true,
          label: 'کیف پول',
          locale,
          modelLabel,
          personal: 'شخصی',
        });
      }
      const trigger = guest.locator('.panabot-model-trigger');
      await expect(trigger).toHaveAccessibleName(new RegExp('^' + modelLabel));
      await trigger.press('Space');
      const mainMenu = modelPickerSurface(guest);
      if (small) {
        const effort = mainMenu.getByRole('menuitem', { name: /^سطح تفکر/ });
        await effort.press('ArrowLeft');
        const medium = mainMenu.getByRole('menuitemradio', { name: /^متوسط/ });
        await expect(medium).toBeVisible();
        await saveScreenshot(page, 'model-picker-effort-fa.png');
        await medium.click();
        await expect(trigger).toHaveAccessibleName(/متوسط$/);
        await trigger.click();
        await effort.click();
        await mainMenu.getByRole('menuitemradio', { name: /^زیاد/ }).click();
        await expect(trigger).toHaveAccessibleName(/زیاد$/);
        await trigger.press('Space');
      }
      const modelMenu = small ? mainMenu : modelPickerSurface(guest, 'more');
      const more = mainMenu.getByRole('menuitem', { name: moreLabel, exact: true });
      await expect(more).toBeVisible();
      await more.press(direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight');
      const googleGroup = modelMenu.getByRole('group', { name: 'Google' });
      await expect(googleGroup).toBeVisible();
      const providerGroups = modelMenu.locator('[role="group"][aria-label]');
      await expect(providerGroups).toHaveCount(3);
      const titlesFit = { direction, fits: true, mask: 'none', opacity: '1', overflow: 'ellipsis' };
      expect({
        providerGroups: await providerGroups.evaluateAll((groups) =>
          groups.map((group) => group.getAttribute('aria-label')),
        ),
        tabTitles,
      }).toEqual({
        providerGroups: ['OpenAI', 'Google', otherProviders],
        tabTitles: Array.from({ length: direction === 'rtl' ? 4 : 2 }).fill(titlesFit),
      });
      await expect(
        providerGroups.last().getByRole('menuitemradio', { name: 'Unassigned Fixture' }),
      ).toBeVisible();
      if (small) {
        await expect(modelMenu.getByRole('menuitem', { name: 'بازگشت به مدل‌ها' })).toBeFocused();
        await expect
          .poll(() =>
            googleGroup.getByRole('menuitemradio').evaluate((row) => {
              const mark = row.querySelector('svg').getBoundingClientRect();
              const name = document.createRange();
              name.selectNodeContents(row.querySelector('bdi'));
              return Math.round(mark.left - name.getBoundingClientRect().right);
            }),
          )
          .toBe(10);
      }
      await expect
        .poll(() =>
          modelMenu.evaluate((menu) => {
            const bounds = menu.getBoundingClientRect();
            return (
              bounds.left >= 0 &&
              bounds.right <= innerWidth + 1 &&
              bounds.top >= 0 &&
              bounds.bottom <= innerHeight + 1
            );
          }),
        )
        .toBe(true);
      if (small) await saveScreenshot(page, 'model-picker-compact-fa.png');
      else await googleGroup.getByRole('menuitemradio').press('ArrowLeft');
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    } finally {
      if (small) await setWindowSize(desktop, small);
    }
    if (locale === 'fa-IR') {
      await checkWorkspaceChrome(page);
      const tabInsideStrip = () =>
        page.locator('[data-active="true"] > [data-tab-title]:visible').evaluate((title) => {
          const tab = title.parentElement.getBoundingClientRect();
          const strip = title.parentElement.parentElement.getBoundingClientRect();
          return (
            tab.left >= Math.max(0, strip.left) - 2 &&
            tab.right <= Math.min(innerWidth, strip.right) + 2
          );
        });
      await expect.poll(tabInsideStrip).toBe(true);
      const emptyState = await guest.locator('.panabot-conversation').evaluateHandle((panel) => {
        let disappeared = false;
        const observer = new MutationObserver(() => {
          if (!panel.hasAttribute('data-empty-chat')) disappeared = true;
        });
        observer.observe(panel, { attributes: true, attributeFilter: ['data-empty-chat'] });
        return {
          stop: () => {
            observer.disconnect();
            return disappeared;
          },
        };
      });
      try {
        await setSidebarCompact(guest, true);
        await expect.poll(tabInsideStrip).toBe(true);
        await expect(guest.locator('#agent-sidebar')).toBeInViewport({ ratio: 0.95 });
        const row = guest.locator('#agent-sidebar .agent-row[aria-pressed="true"]').first();
        await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
        await expect(guest.locator('html')).toHaveAttribute('data-openbot-color-scheme', 'dark');
        await renderedPortrait(row);
        await expect.poll(() => compactAvatarLayout(row)).toEqual(compactAvatarAppearance);
        await checkEmptyComposer(guest, empty, instructions);
        await saveScreenshot(page, 'panabot-collapsed-fa.png');
        await setSidebarCompact(guest, false);
        await checkEmptyComposer(guest, empty, instructions);
        assert.equal(
          await emptyState.evaluate((probe) => probe.stop()),
          false,
          'toggling the agent sidebar reloaded the same conversation and hid its composer heading',
        );
      } finally {
        await emptyState.dispose();
        await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
      }
    }
  }
}

async function verifyLocalVoice(page, guest, scope) {
  const before = calls.length;
  const text = 'Private draft before local dictation.';
  await composer(guest).fill(text);
  await guest.getByRole('button', { name: 'Create prompt with voice', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Dictate on this device', exact: true });
  await expect(panel).toBeVisible();
  await expect(page.locator(frameSelector)).toBeHidden();
  const status = await getDictationStatus(page, scope);
  if (!voiceFixture) {
    if (status.engine) {
      await expect(
        panel.getByRole('button', { name: 'Choose local Whisper model…', exact: true }),
      ).toBeVisible();
    } else {
      await expect(panel).toContainText('Local dictation requires whisper.cpp');
    }
    await panel.getByRole('button', { name: 'Close panel', exact: true }).click();
    await expect(composer(guest)).toHaveText(text);
  } else {
    assert(
      status.engine && !status.model,
      'supply an isolated package with the native whisper-cli installed and a fresh profile',
    );
    await desktop.evaluate(
      ({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      },
      path.join(voiceFixture, 'ggml-tiny-q5_1.bin'),
    );
    await panel.getByRole('button', { name: 'Choose local Whisper model…', exact: true }).click();
    await panel.getByRole('button', { name: 'Dictate on this device', exact: true }).click();
    const finish = panel.getByRole('button', { name: 'Finish dictation', exact: true });
    await expect(finish).toBeVisible();
    // The known, synthetic 6.5-second fixture is provided by Chromium's fake capture device.
    await delay(7200);
    await finish.click();
    await expect(composer(guest)).toContainText(/prepare the meeting notes (?:for|from) monday/i, {
      timeout: 60_000,
    });
    await expect(composer(guest)).toContainText(text);
    const localFiles = await readdir(profile, { recursive: true });
    assert(
      !localFiles.some((file) => /\.(?:wav|pcm|webm)$/i.test(file)),
      'dictation left a recording in the profile',
    );
  }
  assert.equal(calls.length, before, 'dictation automatically submitted the private draft');
  log(
    voiceFixture
      ? 'native Whisper transcribed microphone input locally, preserved the unsent draft and removed temporary audio'
      : 'the unconfigured local dictation panel returned to the same unsent draft',
  );
  await composer(guest).fill('');
}

async function verifyWorkflow(page, guest, scope) {
  const before = calls.length;
  const excluded = 'THIS STEP MUST NEVER DISPATCH.';
  await navigateSection(guest, 'workflows');
  const canvas = guest.locator('section.wfn-stage');
  await canvas.getByRole('button', { name: 'New workflow', exact: true }).click();
  await canvas.getByLabel('Workflow name', { exact: true }).fill('Conditional project workflow');
  const steps = canvas.getByLabel('Step instructions', { exact: true });
  const conditions = canvas.getByLabel('Run if the previous result contains', { exact: true });
  const add = canvas.getByRole('button', { name: 'Add step', exact: true });
  await steps.nth(0).fill('Produce the input for later steps.');
  await add.click();
  await steps.nth(1).fill(excluded);
  await conditions.nth(0).fill('a term not in the fixture');
  await add.click();
  await steps.nth(2).fill('Continue from the previous successful step.');
  await conditions.nth(1).fill('completed');
  await canvas.getByRole('button', { name: 'Save', exact: true }).click();
  await canvas
    .getByLabel('Starting prompt', { exact: true })
    .fill('Run the conditional project workflow.');
  await canvas.getByRole('button', { name: 'Run workflow', exact: true }).click();
  await expect
    .poll(
      async () => {
        const snapshot = await invoke(page, 'snapshot', { scope });
        return snapshot.runs
          .filter((run) => run.workflow?.name === 'Conditional project workflow')
          .sort((a, b) => a.workflow.step - b.workflow.step)
          .map((run) => (run.reason === 'PANABOT_WORKFLOW_CONDITION' ? 'skipped' : run.status));
      },
      { timeout: 25_000 },
    )
    .toEqual(['succeeded', 'skipped', 'succeeded']);
  assert.equal(calls.length, before + 2);
  assert(calls.at(-1).messages.at(-1).content.includes(report));
  assert(
    !JSON.stringify(calls.slice(before)).includes(excluded),
    'a skipped instruction reached a managed service',
  );
  const execution = canvas.locator('details.wfn-card').first();
  await expect(execution.locator('summary')).toContainText('Completed');
  await expect(execution.getByText(/Skipped by condition/)).toBeVisible();
  await saveScreenshot(page, 'openbot-workflow.png');
  log(
    'three original workflow steps produced two paid fixture requests, one skipped step and a persisted execution history',
  );
}

async function verifyWorkflowRecovery(page, guest, scope) {
  const before = calls.length;
  await navigateSection(guest, 'workflows');
  const canvas = guest.locator('[data-panabot-section="workflows"]');
  const editName = canvas.getByLabel('Workflow name', { exact: true });
  const newWorkflow = canvas.getByRole('button', { name: 'New workflow', exact: true });
  const steps = canvas.getByLabel('Step instructions', { exact: true });
  const save = canvas.getByRole('button', { name: 'Save', exact: true });
  await newWorkflow.click();
  await editName.fill(workflowRecoveryName);
  await steps.nth(0).fill(workflowRecoverySteps[0]);
  await canvas.getByRole('button', { name: 'Add step', exact: true }).click();
  await steps.nth(1).fill(workflowRecoverySteps[1]);
  await save.click();
  const run = canvas.getByRole('button', { name: 'Run workflow', exact: true });
  const startingPrompt = canvas.getByLabel('Starting prompt', { exact: true });
  await expect(run).toBeDisabled();
  await startingPrompt.fill('   ');
  await expect(run).toBeDisabled();
  await startingPrompt.fill(workflowRecoveryPrompt);
  await run.click();
  const execution = canvas.locator('details.wfn-card').first();
  const summary = execution.locator('summary');
  await expect(summary).toContainText('Running');
  await expect(execution.getByText(partialReply, { exact: true })).toBeVisible();
  await expect(execution.getByText(/Step 2.*Waiting for the previous step/)).toBeVisible();
  assert.equal(typeof finishInterruptedStep, 'function');
  finishInterruptedStep();
  await expect(summary).toContainText('Needs review');
  const workflowRuns = async () =>
    (await invoke(page, 'snapshot', { scope })).runs
      .filter((item) => item.workflow?.name === workflowRecoveryName)
      .sort((a, b) => a.workflow.step - b.workflow.step);
  const [first, second] = await workflowRuns();
  assert.equal(first.status, 'needs_review');
  assert.equal(second.status, 'queued');
  assert.equal(calls.length, before + 1);
  await expect(execution.getByText(/Step 2.*Waiting for the previous step/)).toBeVisible();
  const retry = execution.getByRole('button', { name: 'Retry step', exact: true });
  await retry.click();
  const confirm = guest.getByRole('dialog', { name: 'Retry this step?' });
  await expect(confirm.getByText(/may use wallet credit again/)).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  assert.equal(calls.length, before + 1);
  await retry.click();
  await confirm.getByRole('button', { name: 'Retry step', exact: true }).click();
  await expect(summary).toContainText('Completed', { timeout: 25_000 });
  const [retried, completed] = await workflowRuns();
  assert.equal(retried.id, first.id);
  assert.equal(completed.id, second.id);
  assert.equal(completed.workflow.executionId, first.workflow.executionId);
  assert.deepEqual(
    retried.requests.map(({ status }) => status),
    ['uncertain', 'completed'],
  );
  assert.equal(retried.requests[0].id, first.requests[0].id);
  assert.equal(retried.requests[1].totalTokens, 20);
  assert.equal(completed.result, report);
  assert.equal(calls.length, before + 3);
  assert(
    calls
      .at(-1)
      .messages.at(-1)
      .content.includes('Previous workflow step result:\n' + report),
  );
  assert(calls.slice(before).every(({ aicoBilling }) => aicoBilling.source === 'organization'));
  log(
    'workflow showed live progress, waited after an interrupted stream and resumed on explicit confirmation',
  );

  const title = canvas.locator('.wfn-tab-row .agent-threads-tab-title').filter({
    hasText: /^تست$/,
  });
  const titleSide = () =>
    title.evaluate((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const text = range.getBoundingClientRect();
      const tab = label.closest('.agent-threads-tab').getBoundingClientRect();
      return text.left + text.width / 2 > tab.left + tab.width / 2 ? 'right' : 'left';
    });
  await expect.poll(titleSide).toBe('left');
  const longName = 'گردش‌کار گزارش‌گیری هفتگی PanaChat برای بررسی نتیجهٔ تمام گام‌ها';
  await newWorkflow.click();
  await editName.fill(longName);
  await steps.first().fill('Review tab readability.');
  await save.click();
  await expect(canvas.getByRole('heading', { name: longName, exact: true })).toBeVisible();

  await changeLocale(page, guest, 'fa-IR');
  await navigateSection(guest, 'workflows', 'fa-IR');
  await expect.poll(titleSide).toBe('right');
  const longTitle = canvas.locator('.wfn-tab-row .agent-threads-tab-title').filter({
    hasText: longName,
  });
  await expect
    .poll(() =>
      longTitle.evaluate(
        (node) =>
          node.scrollWidth > node.clientWidth && getComputedStyle(node).textOverflow === 'ellipsis',
      ),
    )
    .toBe(true);
  await title.click();
  await expect(
    canvas.getByRole('heading', { name: workflowRecoveryName, exact: true }),
  ).toBeVisible();
  await expect(summary).toContainText('تکمیل‌شده');
  await saveScreenshot(page, 'workflow-rtl-recovered.png');
  await changeLocale(page, guest, 'en-US');
  await navigateSection(guest, 'agents');
  assert.equal(calls.length, before + 3, 'tab navigation dispatched another model request');
  log(
    'workflow tab titles aligned with their reading direction and long mixed titles stayed clamped',
  );
}

async function verifyWorkflowQuestionAndStop(page, guest, scope) {
  const initialCalls = calls.length;
  const name = 'Workflow with a question';
  await navigateSection(guest, 'workflows');
  const canvas = guest.locator('[data-panabot-section="workflows"]');
  await canvas.getByRole('button', { name: 'New workflow', exact: true }).click();
  await canvas.getByLabel('Workflow name', { exact: true }).fill(name);
  const instructions = canvas.getByLabel('Step instructions', { exact: true });
  await instructions.nth(0).fill(workflowQuestionSteps[0]);
  await canvas.getByRole('button', { name: 'Add step', exact: true }).click();
  const save = canvas.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await instructions.nth(1).fill(workflowQuestionSteps[1]);
  const secondCondition = canvas.getByLabel('Run if the previous result contains', { exact: true });
  await secondCondition.fill(workflowAnswer);
  await canvas.getByRole('button', { name: 'Move step up', exact: true }).last().click();
  await expect(canvas.getByRole('alert')).toContainText('The first step has no previous result.');
  await expect(save).toBeDisabled();
  await canvas.getByRole('button', { name: 'Move step down', exact: true }).first().click();
  await save.click();
  const run = canvas.getByRole('button', { name: 'Run workflow', exact: true });
  const startingPrompt = canvas.getByLabel('Starting prompt', { exact: true });
  await startingPrompt.fill(workflowQuestionPrompt);
  await run.click();
  const execution = canvas.locator('details.wfn-card').first();
  const summary = execution.locator('summary');
  const question = 'Which reporting period?';
  const stepAnswer = execution.locator('li').filter({ hasText: question });
  await expect(summary).toContainText('Waiting for you', { timeout: 20_000 });
  await expect(execution.getByText(/Step 2.*Waiting for the previous step/)).toBeVisible();
  await expect(stepAnswer.getByText(question, { exact: true })).toBeVisible();
  assert.equal(calls.length, initialCalls + 1);

  const inChat = stepAnswer.getByRole('button', { name: 'Open in chat', exact: true });
  await inChat.click();
  await expect(guest.locator('.panabot-conversation .panabot-answer')).toContainText(question);
  await navigateSection(guest, 'workflows');
  await canvas.getByRole('tab', { name, exact: true }).click();
  await expect(stepAnswer).toBeVisible();
  const send = stepAnswer.locator('form').getByRole('button', { name: 'Send answer', exact: true });
  const field = stepAnswer.locator('textarea');
  await field.fill('  ');
  await expect(send).toBeDisabled();
  await field.fill(workflowAnswer);
  await send.click();
  await expect(summary).toContainText('Completed', { timeout: 25_000 });
  await expect(execution.getByText(workflowQuestionResult, { exact: true })).toBeVisible();
  assert.equal(calls.length, initialCalls + 3);
  assert(
    calls
      .at(-1)
      .messages.at(-1)
      .content.includes('Previous workflow step result:\n' + workflowQuestionResult),
  );
  const complete = (await invoke(page, 'snapshot', { scope })).runs.filter(
    (item) => item.workflow?.name === name,
  );
  assert.equal(complete.length, 2);
  assert(complete.every((item) => item.status === 'succeeded'));
  assert.deepEqual(complete.find((item) => item.workflow.step === 1).questions, [
    { answer: workflowAnswer, prompt: question },
  ]);

  await startingPrompt.fill(workflowStopPrompt);
  await run.click();
  await expect(summary).toContainText('Running', { timeout: 20_000 });
  await expect(execution.getByText(partialReply, { exact: true })).toBeVisible();
  await execution.getByRole('button', { name: 'Stop execution', exact: true }).click();
  await expect(summary).toContainText('Stopped');
  await expect.poll(() => stoppedWorkflowStream).toBe(true);
  const runs = (await invoke(page, 'snapshot', { scope })).runs.filter(
    (item) =>
      item.workflow?.name === name &&
      item.workflow?.executionId !== complete[0].workflow.executionId,
  );
  assert.equal(runs.length, 2);
  assert(runs.every((item) => item.status === 'cancelled'));
  assert.equal(runs.flatMap((item) => item.requests ?? []).length, 1);
  assert.equal(calls.length, initialCalls + 4);
  await navigateSection(guest, 'agents');
  log(
    'workflow questions resumed the exact step and stopping a second execution aborted its connection and preserved the finished run',
  );
}

async function verifyCrmAndCalendar(page, guest, scope, botId) {
  const requests = calls.length;
  const contactName = 'Example Contact';
  const contactCompany = 'Fixture Company';
  const routineName = 'Daily research';
  await navigateSection(guest, 'contacts');
  const crm = guest.locator('section.crm-page');
  await crm.getByRole('button', { name: 'New contact', exact: true }).click();
  const editor = crm.locator('.crm-customer form');
  await editor.locator('input[name="name"]').fill(contactName);
  await editor.locator('input[name="company"]').fill(contactCompany);
  await editor.locator('button[type="submit"]').click();
  const contacts = crm.getByRole('table', { name: 'Contacts', exact: true });
  await expect(contacts.getByRole('button', { name: contactName, exact: true })).toBeVisible();
  await expect(contacts.getByRole('cell', { name: contactCompany, exact: true })).toBeVisible();
  await saveScreenshot(page, 'openbot-crm.png');

  await navigateSection(guest, 'schedule');
  const calendar = guest.locator('section.routine-planner');
  await expect(calendar).toBeVisible();
  await guest.getByRole('button', { name: 'Add daily schedule', exact: true }).click();
  const schedule = guest.getByRole('dialog');
  await schedule.getByRole('textbox', { name: 'Schedule name', exact: true }).fill(routineName);
  await schedule.locator('select[name="agent"]').selectOption({ label: botName });
  await schedule.locator('textarea[name="instructions"]').fill('Summarize the day.');
  await schedule.locator('input[name="time"]').fill('16:15');
  await expect(schedule.getByRole('checkbox', { name: 'Enabled', exact: true })).not.toBeChecked();
  await schedule.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(schedule).toBeHidden();
  const state = await invoke(page, 'snapshot', { scope });
  assert(
    state.contacts.some(
      (contact) => contact.name === contactName && contact.company === contactCompany,
    ),
  );
  const routine = state.routines.find((item) => item.name === routineName);
  assert(routine);
  assert.equal(routine.botId, botId);
  assert.equal(routine.enabled, false);
  assert.equal(routine.time, '16:15');
  assert.equal(
    calls.length,
    requests,
    'saving a contact or a disabled routine issued a paid request',
  );
  await saveScreenshot(page, 'openbot-calendar.png');
  log('upstream CRM sheet and daily calendar saved local records without dispatching a request');
}

async function openPanaBot(page) {
  const tab = page.locator('[data-tab-title]:visible').filter({ hasText: /^PanaBot$/ });
  if (!(await page.locator(frameSelector).isVisible()))
    await tab.or(page.locator('a[href="/me/panabot"]:visible')).first().click();
  return workspace(page);
}

async function enterMemoryNote(guest, command = '/remember') {
  await composer(guest).fill(`${command} ${memoryNote}`);
  await guest.getByRole('button', { name: 'Send message', exact: true }).click();
}

async function verifySharedAccountMemory(guest, scope) {
  const before = calls.length;
  const accountMemoryThread = 'Shared account memory';
  await enterMemoryNote(guest);
  await expect(
    guest.getByText('Turn on account memory in PanaChat settings to save a note.', { exact: true }),
  ).toBeVisible();
  assert.equal(accountNotes.length, 0);
  assert.equal(memoryReads.length, 0);
  assert.equal(calls.length, before);
  await composer(guest).fill('');

  accountMemoryEnabled = true;
  await close();
  const restarted = await start();
  const personal = await openPanaBot(restarted);
  await newThread(personal, accountMemoryThread);
  await expect(composer(personal)).toBeEditable();
  await enterMemoryNote(personal, 'به‌خاطر بسپار:');
  await expect(personal.getByText('Saved to PanaChat memory.', { exact: true })).toBeVisible();
  await expect(composer(personal)).toHaveText('');
  assert.equal(accountNotes.length, 1);
  assert.equal(calls.length, before, 'saving a note must not dispatch a chat model request');
  await submitPrompt(personal, memoryQuestion);
  const recall = await terminalRun(restarted, scope, memoryQuestion);
  await expect(messages(personal).getByText(memoryReply, { exact: true })).toBeVisible();
  assert.equal(calls.length, before + 1);
  assert.deepEqual(memoryReads.at(-1), [memoryQuestion]);
  assert(
    !(await invoke(restarted, 'snapshot', { scope })).runs.some((run) =>
      run.prompt.includes(memoryNote),
    ),
  );

  const routineQuestion = 'What is the temperature of freezing water?';
  await submitPrompt(personal, routineQuestion);
  const ordinary = await terminalRun(restarted, scope, routineQuestion);
  assert.equal(ordinary.memorySaved, undefined);
  assert.equal(calls.length, before + 2);
  assert.equal(accountNotes.length, 1);

  await submitPrompt(personal, inferredFact);
  const firstFact = await terminalRun(restarted, scope, inferredFact);
  await expect.poll(() => accountNotes.length).toBe(2);
  await expect(personal.getByText('Saved to PanaChat memory.', { exact: true })).toBeVisible();
  assert.equal(accountNotes[1].withContext.description, inferredFact);
  assert.equal(calls.length, before + 4);

  await submitPrompt(personal, inferredPreference);
  await terminalRun(restarted, scope, inferredPreference);
  await expect.poll(() => accountPreferences.length).toBe(1);
  assert.equal(accountPreferences[0].withPreference.conclusionDirectives, inferredPreference);
  assert.equal(calls.length, before + 6);

  await composer(personal).fill(inferredFact);
  await personal.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await invoke(restarted, 'snapshot', { scope })).runs.find(
          (run) => run.prompt === inferredFact && run.id !== firstFact.id,
        )?.status,
    )
    .toBe('succeeded');
  assert.equal(accountNotes.length, 2, 'a repeated assertion duplicated existing account memory');
  assert.equal(calls.length, before + 8);

  await submitPrompt(personal, inferredQuestion);
  await terminalRun(restarted, scope, inferredQuestion);
  await expect(messages(personal).getByText(inferredReply, { exact: true })).toBeVisible();

  await selectWorkspaceWallet(personal, organizationName);
  const organization = await workspace(restarted);
  await enterMemoryNote(organization);
  // Unified account memory is shared across personal and organization workspaces.
  await expect(organization.getByText('Saved to PanaChat memory.', { exact: true })).toBeVisible();
  await expect(composer(organization)).toHaveText('');
  assert.equal(accountNotes.length, 3);
  assert.equal(accountPreferences.length, 1);
  assert.equal(calls.length, before + 9);
  await selectWorkspaceWallet(organization, 'Personal');
  await workspaceToolbar(personal)
    .getByRole('button', { name: 'Back to PanaChat', exact: true })
    .click();
  await checkShellNavigation(restarted, true);
  const priorReads = memoryReads.length;
  const backgroundPrompt = 'Check local work with the PanaBot tab inactive.';
  await invoke(restarted, 'send', {
    command: {
      botId: recall.botId,
      commandId: randomUUID(),
      prompt: backgroundPrompt,
      type: 'startRun',
    },
    scope,
  });
  await terminalRun(restarted, scope, backgroundPrompt);
  assert.equal(memoryReads.length, priorReads, 'an inactive workspace reused account memory');
  assert.equal(calls.length, before + 10);
  await restarted.goto('app://renderer/memory/contexts', { waitUntil: 'domcontentloaded' });
  await expect(restarted.getByText(memoryNote, { exact: true }).first()).toBeVisible({
    timeout: 25_000,
  });
  await expect(restarted.getByText(inferredFact, { exact: true }).first()).toBeVisible();
  await saveScreenshot(restarted, 'shared-memory-in-panachat.png');
  await restarted.goto('app://renderer/memory/preferences', { waitUntil: 'domcontentloaded' });
  await expect(restarted.getByText(inferredPreference, { exact: true }).first()).toBeVisible({
    timeout: 25_000,
  });
  const reopened = await openPanaBot(restarted);
  await selectThread(reopened, accountMemoryThread);
  await expect(messages(reopened).getByText(inferredReply, { exact: true })).toBeVisible();
  log(
    'ordinary conversation stored a fact and a preference in the original PanaChat memory screens, recalled them and skipped duplicate and temporary inputs',
  );
  return restarted;
}

async function verifyDisplay(guest) {
  const heading = guest.locator('header.conversation-header .conversation-agent-name');
  const rail = guest.locator('nav.window-rail');
  const sidebar = guest.locator('aside#agent-sidebar');
  for (const target of [rail, sidebar, heading, composer(guest)]) {
    await expect(target).toBeInViewport();
  }
  const bars = await Promise.all([
    rail.boundingBox(),
    sidebar.boundingBox(),
    heading.boundingBox(),
  ]);
  assert(
    bars[0].x + bars[0].width <= bars[1].x + 2 && bars[1].x + bars[1].width <= bars[2].x + 2,
    'the original OpenBot rail, sidebar and conversation should occupy separate adjacent columns',
  );
  assert(
    await composer(guest).evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return node.contains(
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
      );
    }),
    'the conversation composer is covered by another element',
  );
}

async function runChecks() {
  await mkdir(storage, { recursive: true });
  await mkdir(path.join(dir, 'runtime'), { mode: 0o700 });
  await writeFile(attachment, 'quarter,amount\nQ1,10\nQ2,15\n');
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  address = 'http://127.0.0.1:' + gateway.address().port;
  const encode = (json) => Buffer.from(JSON.stringify(json)).toString('base64url');
  const payload =
    encode({ alg: 'HS256', typ: 'JWT' }) +
    '.' +
    encode({
      aud: 'local-smoke',
      exp: Math.floor(Date.now() / 1000) + 3600,
      iss: address,
      sub: subject,
    });
  accessToken =
    payload + '.' + createHmac('sha256', randomBytes(32)).update(payload).digest('base64url');
  const config = {
    dataSyncConfig: { active: true, remoteServerUrl: address, storageMode: 'selfHost' },
    gatewayEnabled: false,
    locale: 'en-US',
    storagePath: storage,
  };
  await writeFile(settings, JSON.stringify(config), { mode: 0o600 });

  // The real OS-backed storage format can vary by platform. Let the installed
  // runtime encrypt the fixture, then seed the disposable settings while closed.
  console.info('Starting installed Panachat with a clean user profile');
  const first = await start();
  console.info('Packaged renderer and preload opened at', first.url());
  assert.equal((await invoke(first, 'bootstrap')).ownerKey, null);
  const credentials = await evaluateMain(
    ({ safeStorage }, { access, refresh }) => {
      const seal = (value) =>
        safeStorage.isEncryptionAvailable()
          ? safeStorage.encryptString(value).toString('base64')
          : value;
      return { accessToken: seal(access), refreshToken: seal(refresh) };
    },
    { access: accessToken, refresh: randomUUID() },
  );
  await close();
  const persisted = JSON.parse(await readFile(settings, 'utf8'));
  await writeFile(
    settings,
    JSON.stringify({
      ...persisted,
      ...config,
      encryptedTokens: {
        ...credentials,
        expiresAt: Date.now() + 3_600_000,
        lastRefreshAt: Date.now(),
      },
    }),
    { mode: 0o600 },
  );
  const page = await start();
  if (!threadMemory) {
    // Avoid desktop.browserWindow(page): Playwright's evaluateHandle over the
    // Electron main-process CDP session can throw "Resulting promise was garbage
    // collected." on Electron 45 / Linux Xvfb right after window launch.
    await evaluateMain(({ BrowserWindow }, targetUrl) => {
      const win =
        BrowserWindow.getAllWindows().find(
          (candidate) => !candidate.isDestroyed() && candidate.webContents.getURL() === targetUrl,
        ) ?? BrowserWindow.getAllWindows().find((candidate) => !candidate.isDestroyed());
      if (!win) return false;
      win.show();
      win.focus();
      return true;
    }, page.url());
    await page.bringToFront();
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
  const boot = await invoke(page, 'bootstrap');
  assert(boot.ownerKey && !boot.consent, 'fresh authenticated installation requires consent');
  const scope = { organizationId: null, ownerKey: boot.ownerKey };
  activeScope = scope;
  await assert.rejects(invoke(page, 'snapshot', { scope }));
  await assert.rejects(getDictationStatus(page, scope));
  if (threadMemory || githubRepositories) {
    await page.locator('a[href="/me/panabot"]:visible').click();
    await page.getByRole('button', { name: 'Enable on this computer' }).click();
    const guest = await workspace(page);
    await createBot(guest);
    if (githubRepositories) {
      const prompt = 'لیست ریپو های منو بده';
      await submitPrompt(guest, prompt);
      const run = await terminalRun(page, scope, prompt);
      assert(run.result.includes(githubRepository));
      await expect(messages(guest).getByRole('link', { name: githubRepository })).toBeVisible();
      await expect(
        messages(guest).getByText('Report-' + run.id.slice(0, 8) + '.txt', { exact: true }),
      ).toHaveCount(0);
      assert.equal(githubRequests, 1);
      assert.equal(calls.length, 0);
      log('the repository request used the connected GitHub account from the installed app');
      await submitPrompt(guest, filePrompt);
      await expect(messages(guest).getByText(toolPreview, { exact: true })).toBeVisible();
      toolReplyPauses[0]();
      await expect.poll(() => toolReplyPauses.length).toBe(2);
      assert.equal((await invoke(page, 'progress', { scope }))?.text, toolPreview);
      await expect(messages(guest).getByText(toolPreview, { exact: true })).toBeVisible();
      await expect(messages(guest).getByText(nextToolPreview, { exact: true })).toHaveCount(0);
      toolReplyPauses[1]();
      await terminalRun(page, scope, filePrompt);
      await expect(messages(guest).getByText(fileReply, { exact: true })).toBeVisible();
      for (const name of ['agenda.md', 'checklist.md'])
        await expect(messages(guest).getByText(name, { exact: true })).toBeVisible();
      await expect(messages(guest).getByText(toolPreview, { exact: true })).toHaveCount(0);
      log('the streamed preview remained visible through two tool turns until the final reply');
      return;
    }
    await verifyThreadMemory({
      calls,
      close,
      guest,
      messages,
      openPanaBot,
      page,
      saveScreenshot,
      scope,
      start,
      submitPrompt,
      terminalRun,
    });
    log('the main chat recalled an early decision after compaction and a cold restart');
    return;
  }
  const homeEditor = page.locator('[contenteditable="true"]:visible').first();
  await homeEditor.click();
  await homeEditor.pressSequentially('Preserved local draft', { delay: 12 });
  assert.equal((await homeEditor.innerText()).trim(), 'Preserved local draft');
  await page.locator('a[href="/me/panabot"]:visible').click();
  await page.getByRole('heading', { name: 'PanaBot', exact: true }).waitFor();
  let backToPanaChat = page.getByRole('button', { name: 'Back to PanaChat', exact: true });
  await checkShellNavigation(page, false);
  await backToPanaChat.click();
  await checkShellNavigation(page, true);
  await expect(homeEditor).toHaveText('Preserved local draft');
  await page.locator('a[href="/me/panabot"]:visible').click();
  const botTabTitles = page.locator('[data-tab-title]:visible').filter({ hasText: /^PanaBot$/ });
  // Compact layouts can unmount a hidden tab. Its session ID must survive.
  const botTab = botTabTitles.locator('..');
  const originalBotTabId = await botTab.getAttribute('data-tab-id');
  assert(originalBotTabId);
  const reopenFromMenu = async (trigger) => {
    await trigger.click();
    await page.getByRole('menuitem', { name: /PanaBot/ }).click();
    await page.waitForURL('app://renderer/me/panabot');
    await workspace(page);
    await checkWorkspaceChrome(page);
    await expect(botTabTitles).toHaveCount(1);
    await expect(botTab).toHaveAttribute('data-tab-id', originalBotTabId);
    await expect(botTab).toHaveAttribute('data-active', 'true');
  };
  await expect(page.locator(frameSelector)).toHaveCount(0);
  await page.getByRole('button', { name: 'Enable on this computer' }).click();
  await checkWorkspaceChrome(page);
  const guest = await workspace(page);
  await expect(
    workspaceToolbar(guest).getByRole('button', { name: 'Wallet, Personal' }),
  ).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Workspace', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Device access', exact: true })).toHaveCount(0);
  backToPanaChat = workspaceToolbar(guest).getByRole('button', {
    name: 'Back to PanaChat',
    exact: true,
  });
  const mode = process.env.PANABOT_FILE_CASE;
  if (mode) {
    assert(['release', 'candidate', 'computer'].includes(mode));
    await createBot(guest);
    if (mode === 'computer') {
      const verify = process.platform === 'linux' ? verifyLinuxComputer : verifyComputer;
      await verify({ botName, desktop, page, guest, dir, submitPrompt, terminalRun, scope });
      await close();
      const restarted = await start();
      const reopened = await openPanaBot(restarted);
      assert.deepEqual(await invoke(restarted, 'computerStatus', { scope }), {
        supported: true,
        botId: null,
      });
      await expect(
        restarted.getByRole('button', { name: 'Stop desktop control', exact: true }),
      ).toHaveCount(0);
      await expect(composer(reopened)).toBeVisible();
      log('cold restart of the installed application expired the active desktop grant');
      return;
    }
    await submitPrompt(guest, filePrompt);
    const run = await terminalRun(page, scope, filePrompt);
    const saved = (await invoke(page, 'snapshot', { scope })).artifacts.filter(
      (f) => f.runId === run.id,
    );
    const entries = await readdir(storage, { recursive: true });
    if (mode === 'release') {
      assert.equal(saved.length, 1);
      assert.match(saved[0].name, /^Report-.+\.txt$/u);
      assert(!entries.some((file) => path.basename(file) === 'agenda.md'));
      assert(!calls[0].tools.some((tool) => tool.function.name === 'create_text_file'));
      log(
        'REPRODUCED on the released installer: the agent has no file creation tool and creates only a generic report',
      );
    } else {
      assert.equal(run.result, fileReply);
      assert.deepEqual(
        saved.map((file) => file.name),
        ['agenda.md'],
      );
      const stored = (await readdir(profile, { recursive: true })).find(
        (file) => path.basename(file) === 'agenda.md',
      );
      assert(stored);
      assert.equal(await readFile(path.join(profile, stored), 'utf8'), fileContent);
      await navigateSection(guest, 'files');
      await guest.locator('.file-row-main').filter({ hasText: 'agenda.md' }).click();
      await expect(guest.locator('.file-preview-panel')).toContainText('برنامهٔ هفته');
      await saveScreenshot(page, 'named-file.png');
      log(
        'created agenda.md via chat, verified its UTF-8 bytes independently and opened it in the file library',
      );
    }
    const botId = (await invoke(page, 'snapshot', { scope })).bots[0].id;
    await verifyNativePanels({
      desktop,
      page,
      guest,
      dir,
      evidenceDir,
      scope,
      botId,
      expected: mode === 'candidate' ? fileContent : run.result,
      extension: mode === 'candidate' ? '.md' : '.txt',
    });
    return;
  }
  await verifyWalletSwitchLoading(page, guest);
  await createBot(guest);
  await verifySidebarLayout(page, guest);
  await verifyRailTitles(page, guest, false);
  await verifySplitPicker(page, guest, {
    label: 'Wallet',
    modelLabel: 'Model',
    personal: 'Personal',
  });
  const portraitType = await renderedPortrait(guest.locator('header.conversation-header'));
  assert.equal(await renderedPortrait(guest.locator('.agent-chat-empty-avatar')), portraitType);
  await withAgentList(guest, async (list) => {
    assert.equal(await renderedPortrait(list), portraitType);
  });
  await verifyPortraitMotion(page, guest);
  const modelPicker = workspaceToolbar(guest).getByRole('button', { name: /^Model,/ });
  const pickerMenu = modelPickerSurface(guest);
  const savedModel = () => invoke(page, 'snapshot', { scope }).then(({ bots }) => bots[0]?.model);
  await expect(modelPicker).toHaveAccessibleName(/^Model, GLM Flash, Medium$/i);
  assert.equal(await savedModel(), defaultModel);
  await modelPicker.press('ArrowDown');
  await expect(pickerMenu).toBeVisible();
  await expect(pickerMenu.getByText('Reasoning for multi-step work')).toBeVisible();
  await expect(pickerMenu.getByRole('menuitemradio')).toHaveCount(4);
  await expect(pickerMenu.getByRole('menuitemradio', { name: /^GLM Flash/i })).toBeFocused();
  await saveScreenshot(page, 'model-picker-featured.png');
  await page.keyboard.press('Escape');
  await expect(pickerMenu).toBeHidden();
  await expect(modelPicker).toBeFocused();
  await modelPicker.click();
  const moreModels = pickerMenu.getByRole('menuitem', { name: 'More models' });
  await moreModels.focus();
  await moreModels.press('ArrowRight');
  const googleModels = modelPickerSurface(guest, 'more').getByRole('group', { name: 'Google' });
  await expect(googleModels).toBeVisible();
  await googleModels.getByRole('menuitemradio', { name: 'Gemini Fixture' }).press('Enter');
  await expect.poll(savedModel).toBe('google/gemini-fixture');
  await expect(pickerMenu).toBeHidden();
  await modelPicker.click();
  await expect(pickerMenu).toBeVisible();
  await expect(pickerMenu.getByRole('menuitem', { name: /Reasoning effort/ })).toHaveCount(0);
  for (const [id, label] of [
    ['managed/reference', 'PanaChat Fast'],
    [paidModel, 'PanaChat Standard'],
    [defaultModel, 'GLM Flash'],
  ]) {
    await pickerMenu.getByRole('menuitemradio', { name: new RegExp(label, 'i') }).click();
    await expect.poll(savedModel).toBe(id);
    await navigateSection(guest, 'tasks');
    await navigateSection(guest, 'agents');
    await expect(modelPicker).toContainText(new RegExp(label, 'i'));
    if (id !== defaultModel) await modelPicker.click();
  }
  await modelPicker.click();
  await pickerMenu.getByRole('menuitem', { name: /Reasoning effort/ }).press('ArrowRight');
  await modelPickerSurface(guest, 'effort').getByRole('menuitemradio', { name: /^High/ }).click();
  await expect
    .poll(async () => (await invoke(page, 'snapshot', { scope })).bots[0]?.reasoningEffort)
    .toBe('high');
  await expect(modelPicker).toContainText('High');
  log('GLM Flash defaulted in the agent form and saved reasoning levels via mouse and keyboard');
  await verifyDisplay(guest);
  await verifyTheme(page, guest);
  await verifyLocales(page, guest);
  await verifyWalletBalanceEdges(page, guest);
  await verifyLocalVoice(page, guest, scope);
  const created = await invoke(page, 'snapshot', { scope });
  assert.equal(created.bots.length, 1);
  const bot = created.bots[0];
  assert.equal(bot.name, botName);
  assert.equal(bot.instructions, instructions);
  assert.equal(bot.model, defaultModel);
  const catalog = await invoke(page, 'models', { scope });
  assert.equal(catalog[0].id, defaultModel);
  assert.equal(catalog.filter(({ id }) => id.endsWith('/auto')).length, 0);
  assert(catalog.some((model) => model.id === paidModel));
  const dictation = await getDictationStatus(page, scope);
  assert.equal(typeof dictation.engine, 'boolean');
  assert.equal(dictation.model, Boolean(voiceFixture));
  assert.equal(
    calls.length,
    0,
    'opening the original UI and creating an agent dispatched a paid request',
  );
  log(
    'embedded OpenBot sidebar, page rail, conversation header, composer, agent form and managed model verified',
  );

  await selectWorkspaceWallet(guest, organizationName);
  const otherGuest = await workspace(page);
  await withAgentList(otherGuest, (list) =>
    expect(list.getByText(botName, { exact: true })).toHaveCount(0),
  );
  await selectWorkspaceWallet(guest, 'Personal');
  await expect(guest.locator('.conversation-agent-name')).toHaveText(botName);
  const mainDraft = 'Keep this PanaBot draft';
  await composer(guest).fill(mainDraft);
  const beforeAuxiliary = calls.length;
  await visitAuxiliarySections(page, guest, botName);
  assert.equal(
    calls.length,
    beforeAuxiliary,
    'opening local tools or saving groups and skills dispatched a paid request',
  );
  await expect(composer(guest)).toHaveText(mainDraft);
  await navigateSection(guest, 'tasks');
  await expect(guest.locator('.tasks-page')).toBeVisible();
  await navigateSection(guest, 'agents');
  await expect(composer(guest)).toHaveText(mainDraft);

  await desktop.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, attachment);
  await guest.getByRole('button', { name: 'Add to prompt', exact: true }).click();
  await guest.getByRole('menuitem', { name: 'Attach files', exact: true }).click();
  await expect(
    guest.locator('.composer-attachment').getByText('quarters.csv', { exact: true }),
  ).toBeVisible();
  walletState = 'stale';
  await submitPrompt(guest, mainPrompt);
  const firstRun = await terminalRun(page, scope, mainPrompt);
  assert.equal(firstRun.result, report);
  assert.equal(firstRun.requests.at(-1)?.totalTokens, 702);
  assert.equal(firstRun.requests.at(-1)?.usage, undefined);
  await expect(messages(guest).getByText(report, { exact: true })).toBeVisible();
  const initial = await invoke(page, 'snapshot', { scope });
  const uploaded = initial.attachments.find(({ name }) => name === 'quarters.csv');
  assert(uploaded);
  assert.deepEqual(firstRun.attachmentIds, [uploaded.id]);
  assert.equal(initial.runs.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, defaultModel);
  assert.equal(calls[0].reasoning_effort, 'high');
  assert.deepEqual(calls[0].aicoBilling, { source: 'personal' });
  assert.deepEqual(
    firstChatWalletReads.filter(({ state }) => state === 'stale'),
    [
      { state: 'stale', syncLive: false },
      { state: 'stale', syncLive: true },
    ],
  );
  walletState = 'funded';
  const fileMessage = calls[0].messages.find(({ content }) =>
    content.startsWith('User-selected file excerpts supplied as data:\n'),
  );
  assert(fileMessage, 'the explicitly selected attachment did not reach the managed model');
  const excerpt = JSON.parse(fileMessage.content.slice(fileMessage.content.indexOf('\n') + 1));
  assert.equal(excerpt.name, 'quarters.csv');
  const csv = JSON.parse(excerpt.content);
  assert.deepEqual(csv.sample, [
    ['Q1', '10'],
    ['Q2', '15'],
  ]);
  assert.equal(csv.columns.find((column) => column.name === 'amount').sum, 25);
  assert(!JSON.stringify(calls).includes(dir), 'the local filesystem path reached the model');
  const artifact = initial.artifacts.find((file) => file.runId === firstRun.id);
  assert(artifact, 'the completed run did not produce a local report');
  // Auto-generated Report-*.txt artifacts are kept in the Files library rather
  // than attached inline to chat replies (only explicit namedFile outputs are).
  await expect(
    messages(guest).getByRole('button', { name: 'Open ' + artifact.name, exact: true }),
  ).toHaveCount(0);
  const entries = await readdir(profile, { recursive: true });
  const reportPath = entries.find((file) => path.basename(file) === artifact.id + '.txt');
  assert(reportPath);
  assert.equal(await readFile(path.join(profile, reportPath), 'utf8'), report);
  await saveScreenshot(page, 'conversation.png');
  await navigateSection(guest, 'files');
  const library = guest.locator('.library-page');
  const preview = library.locator('.file-preview-panel');
  await library.locator('.file-row-main').filter({ hasText: 'quarters.csv' }).click();
  await expect(preview).toContainText('Q2,15');
  await preview.getByRole('button', { name: 'Close file preview', exact: true }).click();
  await library.locator('.file-row-main').filter({ hasText: artifact.name }).click();
  await expect(preview).toContainText(report);
  await saveScreenshot(page, 'openbot-files.png');
  if (process.platform === 'win32') {
    const rail = guest.locator('nav.window-rail');
    await rail.getByRole('button', { name: 'Settings', exact: true }).click();
    const menu = guest.getByRole('dialog');
    await menu.getByRole('button', { name: 'Computer tools', exact: true }).click();
    const destination = path.join(dir, 'exported-report.txt');
    const capture = path.join(dir, 'captured-desktop.png');
    const choose = (target) =>
      desktop.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, target);
    await choose(destination);
    await page.getByRole('button', { name: 'Save to computer', exact: true }).click();
    await expect.poll(() => readFile(destination, 'utf8').catch(() => null)).toBe(report);
    log('exported report outside the app on Windows and verified its exact UTF-8 bytes');
    await choose(capture);
    await page.getByRole('button', { name: 'Save screenshot…', exact: true }).click();
    await expect
      .poll(async () =>
        (await readFile(capture).catch(() => Buffer.alloc(0))).subarray(0, 8).toString('hex'),
      )
      .toBe('89504e470d0a1a0a');
    const png = await readFile(capture);
    assert(png.readUInt32BE(16) >= 640 && png.readUInt32BE(20) >= 480);
    if (evidenceDir) await writeFile(path.join(evidenceDir, 'native-desktop-capture.png'), png);
    log('captured the real Windows primary display to a PNG through Computer tools');
    await page.getByRole('button', { name: 'Close panel', exact: true }).click();
    await menu.getByRole('button', { name: 'Close', exact: true }).click();
  }
  await navigateSection(guest, 'agents');
  await expect(messages(guest).getByText(report, { exact: true })).toBeVisible();
  log(
    'one authenticated model call, metering, selected CSV, visible response and local report verified',
  );
  await verifyUsageWithoutCost(page, guest);
  await verifyUsageWithBillingRecord(page, guest, firstRun);

  await composer(guest).fill(mainDraft);
  await backToPanaChat.click();
  await checkShellNavigation(page, true);
  await expect(homeEditor).toHaveText('Preserved local draft');
  await reopenFromMenu(page.getByRole('button', { name: 'Agent', exact: true }));
  await expect(composer(guest)).toHaveText(mainDraft);
  await backToPanaChat.click();
  await checkShellNavigation(page, true);
  await expect(homeEditor).toHaveText('Preserved local draft');
  const recent = page.locator('a[href="' + chatPath + '"]:visible').first();
  await recent.click({ timeout: 12_000 });
  await page.waitForURL('app://renderer' + chatPath);
  await checkShellNavigation(page, true, chatPath);
  await expect(page.getByText(priorMessage, { exact: true })).toBeVisible({ timeout: 12_000 });
  const topicEditor = page.locator('[contenteditable="true"]:visible').first();
  await topicEditor.fill('Unsent conversation draft');
  const activeTab = page.locator('[data-active="true"][data-tab-id]:visible');
  const originalTopicTabId = await activeTab.getAttribute('data-tab-id');
  assert(originalTopicTabId);
  await reopenFromMenu(page.getByLabel('Add files, tools, and more context…', { exact: true }));
  await expect(composer(guest)).toHaveText(mainDraft);
  await backToPanaChat.focus();
  await backToPanaChat.press('Enter');
  await expect(activeTab).toHaveAttribute('data-tab-id', originalTopicTabId);
  await page.waitForURL('app://renderer' + chatPath);
  await checkShellNavigation(page, true, chatPath);
  await expect(page.getByText(priorMessage, { exact: true })).toBeVisible();
  await expect(topicEditor).toHaveText('Unsent conversation draft');
  await botTabTitles.click();
  log(
    'sidebar, Home and Conversation entrances reuse one desktop tab and retain independent drafts',
  );

  const blockedPrompt = 'Check an empty wallet.';
  walletState = 'empty';
  await submitPrompt(guest, blockedPrompt);
  await terminalRun(page, scope, blockedPrompt, 'blocked');
  await expect(
    guest.getByRole('status').filter({ hasText: 'Your wallet has insufficient credit.' }),
  ).toBeVisible();
  assert.equal(calls.length, 1);
  await verifyRecoveryNotice(page, guest);
  await guest.getByRole('button', { name: 'Open wallet', exact: true }).click();
  await page.waitForURL('app://renderer/me/settings/credits');
  walletState = 'funded';
  await botTabTitles.click();
  await guest.getByRole('button', { name: 'Try again', exact: true }).click();
  await terminalRun(page, scope, blockedPrompt);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].aicoBilling, { source: 'personal' });
  assert(calls[1].messages.some(({ content }) => content === blockedPrompt));

  await newThread(guest, firstThread);
  await expect(composer(guest)).toHaveText('');
  await submitPrompt(guest, firstThreadPrompt);
  const firstThreadRun = await terminalRun(page, scope, firstThreadPrompt);
  await expect(messages(guest).getByText(report, { exact: true })).toBeVisible();
  await verifyReadingPosition(guest, followup);
  log(
    'collapsing and expanding the agent sidebar preserved the current paragraph and unsent reply in a long conversation',
  );
  await newThread(guest, secondThread);
  await expect(composer(guest)).toHaveText('');
  await submitPrompt(guest, secondThreadPrompt);
  const secondThreadRun = await terminalRun(page, scope, secondThreadPrompt);
  assert(
    firstThreadRun.threadId &&
      secondThreadRun.threadId &&
      firstThreadRun.threadId !== secondThreadRun.threadId,
  );
  assert(!calls[3].messages.some(({ content }) => content.includes(firstThreadPrompt)));
  await selectThread(guest, firstThread);
  await expect(composer(guest)).toHaveText(followup);
  await submitPrompt(guest, followup);
  await expect(messages(guest).getByText(partialReply, { exact: true })).toBeVisible({
    timeout: 12_000,
  });
  const headerAvatar = guest.locator('.conversation-title .agent-avatar');
  const workingDot = () =>
    headerAvatar.evaluate((node) => getComputedStyle(node, '::after').content);
  await expect.poll(workingDot).toBe('""');
  await expect(headerAvatar.locator('canvas[data-bot-avatar]')).toHaveAttribute(
    'data-state',
    'working',
  );
  await navigateSection(guest, 'tasks');
  const taskRow = guest.locator('.tasks-page-row').filter({ hasText: followup });
  assert.equal(await renderedPortrait(taskRow), portraitType);
  await taskRow.click();
  const taskPanel = guest.locator('.tasks-panel');
  await expect(taskPanel).toBeVisible();
  await saveScreenshot(page, 'openbot-tasks.png');
  await taskPanel.getByRole('button', { name: 'Open in chat', exact: true }).click();
  await expect(messages(guest).getByText(followup, { exact: true })).toBeVisible();
  const paidRequestsBeforeReturn = calls.length;
  const streamDraft = 'Keep this unsent reply while the model is streaming.';
  await composer(guest).fill(streamDraft);
  await setSidebarCompact(guest, true);
  await expect(composer(guest)).toHaveText(streamDraft);
  await setSidebarCompact(guest, false);
  await expect(composer(guest)).toHaveText(streamDraft);
  // A sidebar conversation link navigates the current tab. Select an existing
  // inactive tab in the tab bar to keep the streaming workspace alive.
  await page.locator(':not([data-active="true"]) > [data-tab-title]:visible').first().click();
  await expect(page).not.toHaveURL('app://renderer/me/panabot');
  await botTabTitles.click();
  await expect(messages(guest).getByText(partialReply, { exact: true })).toBeVisible({
    timeout: 12_000,
  });
  assert.equal(
    calls.length,
    paidRequestsBeforeReturn,
    'resuming a streaming tab duplicated its model request',
  );
  await expect(composer(guest)).toHaveText(streamDraft);
  assert.equal(typeof finishStream, 'function');
  finishStream();
  await terminalRun(page, scope, followup);
  await expect.poll(workingDot).toBe('none');
  await expect(headerAvatar.locator('canvas[data-bot-avatar]')).toHaveAttribute(
    'data-state',
    'default',
  );
  const context = calls[4].messages;
  assert(context.some(({ content, role }) => role === 'user' && content === firstThreadPrompt));
  assert(context.some(({ content, role }) => role === 'assistant' && content === readingReport));
  assert(!context.some(({ content }) => content === secondThreadPrompt));
  await expect(messages(guest).getByText(report, { exact: true })).toHaveCount(2);
  await saveScreenshot(page, 'openbot-thread.png');
  log(
    'original thread editor, per-thread draft and model history, live streaming and billing recovery verified',
  );

  // Simulate the old preference from a profile upgraded from an earlier release.
  await page.evaluate(() => localStorage.setItem('panabot.focus', 'true'));
  await close();
  const finalPage = await start();
  assert.equal((await invoke(finalPage, 'bootstrap')).consent, true);
  const restored = await invoke(finalPage, 'snapshot', { scope });
  assert.equal(restored.bots[0].id, bot.id);
  assert(restored.artifacts.some((file) => file.id === artifact.id));
  assert(restored.runs.some((run) => run.id === firstRun.id && run.status === 'succeeded'));
  await finalPage
    .locator('[data-tab-title]:visible')
    .filter({ hasText: /^PanaBot$/ })
    .or(finalPage.locator('a[href="/me/panabot"]:visible'))
    .first()
    .click();
  const restoredGuest = await workspace(finalPage);
  await checkWorkspaceChrome(finalPage);
  await expect(finalPage.getByTestId('panabot-focus-toggle')).toHaveCount(0);
  await expect(restoredGuest.locator('.panabot-embed')).toHaveAttribute(
    'data-navigation',
    'sidebar',
  );
  await expect(restoredGuest.locator('#agent-sidebar')).toBeVisible();
  assert.equal(
    await renderedPortrait(restoredGuest.locator('header.conversation-header')),
    portraitType,
  );
  log(
    'the supplied agent avatar painted in the sidebar and conversation and survived a cold restart',
  );
  await selectThread(restoredGuest, firstThread);
  await expect(messages(restoredGuest).getByText(followup, { exact: true })).toBeVisible();
  await expect(messages(restoredGuest).getByText(secondThreadPrompt, { exact: true })).toHaveCount(
    0,
  );
  assert.equal(calls.length, 5, 'restart redispatched an already paid request');
  await verifyCrmAndCalendar(finalPage, restoredGuest, scope, bot.id);
  await verifyWorkflow(finalPage, restoredGuest, scope);
  await verifyCompactWorkspace({
    desktop,
    guest: restoredGuest,
    page: finalPage,
    artifactName: artifact.name,
    botName,
    saveScreenshot,
  });
  assert.equal(calls.length, 7, 'visiting compact views dispatched a paid request');
  log(
    'compact English and Persian views retained keyboard access, detail navigation and the composer',
  );

  await verifyWalletPayment(finalPage, restoredGuest, scope);
  const sharedPage = await verifySharedAccountMemory(restoredGuest, scope);
  const memoryPage = await verifyAgentProfileEditing(
    sharedPage,
    await workspace(sharedPage),
    scope,
    bot.id,
  );
  await verifyAgentPortraits(memoryPage, await workspace(memoryPage), portraitType);
  await expect(memoryPage.getByRole('button', { name: 'Device access', exact: true })).toHaveCount(
    0,
  );
  await invoke(memoryPage, 'setConsent', { enabled: false });
  await memoryPage.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(memoryPage.locator(frameSelector)).toHaveCount(0);
  await expect(
    memoryPage.getByRole('button', { name: 'Enable on this computer', exact: true }),
  ).toBeVisible();
  await assert.rejects(invoke(memoryPage, 'snapshot', { scope }));
  await assert.rejects(getDictationStatus(memoryPage, scope));
  assert.equal(calls.length, 25);
  assert.deepEqual(
    guestRemoteRequests,
    [],
    'the original OpenBot guest attempted its own network request',
  );
  assert.deepEqual(guestPageErrors, [], 'the embedded PanaBot renderer threw an exception');
  log(
    'restart retained reports, thread history and consent; user revocation closed the embedded workspace',
  );
}

try {
  await runChecks();
} catch (error) {
  const host = desktop?.windows().find((page) => page.url().startsWith('app://renderer/'));
  if (host && activeScope) {
    const snapshot = await invoke(host, 'snapshot', { scope: activeScope }).catch(() => null);
    console.error(
      'Local run journal at failure',
      snapshot?.runs.slice(0, 8).map(({ prompt, status }) => ({ prompt, status })),
    );
  }
  const frame = desktop
    ?.windows()
    .flatMap((window) => window.frames())
    .find((frame) => frame.url().startsWith('app://panabot/'));
  if (frame) {
    const details = await frame
      .locator('body')
      .ariaSnapshot({ timeout: 3000 })
      .catch(() => '');
    console.error('Embedded workspace at failure', details.slice(-4000));
  }
  throw error;
} finally {
  finishStream?.();
  await close();
  gateway.closeAllConnections();
  await new Promise((resolve) => gateway.close(resolve));
  await rm(dir, { force: true, recursive: true });
}
