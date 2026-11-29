// Run against the locally packaged executable in a disposable, loopback-only OS
// network namespace. The gateway issues a synthetic test identity. All product
// calls originate in the packaged app's own renderer and cross its real preload.
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { _electron as electron } from '@playwright/test';

const executable = process.argv[2];
assert(
  executable && path.isAbsolute(executable),
  'Pass the absolute path to the packaged executable.',
);
assert(
  Object.values(networkInterfaces())
    .flat()
    .every((address) => address.internal),
  'Run this smoke test in a network namespace with only a loopback interface.',
);
const dir = await mkdtemp(path.join(tmpdir(), 'panachat-packaged-smoke-'));
const profile = path.join(dir, 'profile');
const storage = path.join(profile, 'storage');
const settings = path.join(profile, 'panachat-settings.json');
const attachment = path.join(dir, 'quarters.csv');
const report = 'Synthetic signed-in mission completed.';
const subject = 'offline-desktop-test';
const paidModel = 'managed/test';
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
let accessToken;
let address;
let desktop;
const result = (json) => ({ result: { data: { json } } });
const gateway = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (url.pathname === '/api/version') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ version: '99.0.0' }));
      return;
    }
    if (url.pathname === '/webapi/chat/aico') {
      assert.equal(req.headers['oidc-auth'], accessToken);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      calls.push(JSON.parse(Buffer.concat(chunks).toString()));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: text\ndata: ' + JSON.stringify(report) + '\n\n');
      res.end('event: stop\ndata: "stop"\n\n');
      return;
    }
    const outputs = {
      'aiModel.getAiProviderModelList': [
        { displayName: 'Local paid model fixture', id: paidModel },
      ],
      'aicoBilling.getMyBillingSources': {
        sources: [{ isActive: true, remainingMicroUsd: '1000', source: 'personal' }],
      },
      'aicoBilling.getManagedProviderStatus': {
        brandName: 'PanaChat',
        hasCredit: true,
        managed: true,
        providerId: 'aico',
        runtimeProviderId: 'openrouter',
      },
      'organization.getMine': [{ id: 'personal', name: 'Demo organization', status: 'active' }],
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
      'user.getUserState': {
        hasConversation: true,
        isOnboard: true,
        onboarding: { finishedAt: new Date().toISOString() },
        preference: {},
        settings: { general: { language: 'en-US', responseLanguage: 'en-US', timezone: 'UTC' } },
        userId: subject,
        username: subject,
      },
    };
    const names = decodeURIComponent(url.pathname).split('/').pop().split(',');
    if (
      names.some((n) =>
        [
          'aicoBilling.getMyBillingSources',
          'aiModel.getAiProviderModelList',
          'organization.getMine',
        ].includes(n),
      )
    ) {
      assert.equal(req.headers['oidc-auth'], accessToken);
    }
    res.setHeader('content-type', 'application/json');
    if (url.pathname.startsWith('/trpc/')) {
      const out = names.map((name) => result(outputs[name] ?? null));
      res.end(JSON.stringify(url.searchParams.has('batch') ? out : out[0]));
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
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--password-store=basic',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--lang=en-US',
      '--user-data-dir=' + profile,
    ],
    cwd: dir,
    env: {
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
  assert.equal(await desktop.evaluate(({ app }) => app.getPath('userData')), profile);
  assert(
    await desktop.evaluate(({ app }) => app.isPackaged),
    'smoke must exercise a packaged Electron app',
  );
  const deadline = Date.now() + 45_000;
  do {
    for (const page of desktop.windows()) {
      if (!page.url().startsWith('app://renderer/') || /(?:overlay|popup)\.html/.test(page.url()))
        continue;
      if (
        await page
          .evaluate(() => typeof window.electronAPI?.invoke === 'function')
          .catch(() => false)
      )
        return page;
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

try {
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
  const first = await start();
  assert.equal((await invoke(first, 'bootstrap')).ownerKey, null);
  const credentials = await desktop.evaluate(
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
  await desktop.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((win) =>
      win.webContents.getURL().startsWith('app://renderer/'),
    );
    window.show();
    window.focus();
  });
  await page.bringToFront();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const boot = await invoke(page, 'bootstrap');
  assert(boot.ownerKey && !boot.consent, 'fresh authenticated installation requires consent');
  const scope = { organizationId: null, ownerKey: boot.ownerKey };
  await assert.rejects(invoke(page, 'snapshot', { scope }));
  await assert.rejects(getDictationStatus(page, scope));
  const homeEditor = page.locator('[contenteditable="true"]:visible').first();
  await homeEditor.click();
  await homeEditor.pressSequentially('Preserved local draft', { delay: 12 });
  assert.equal((await homeEditor.innerText()).trim(), 'Preserved local draft');
  await page.locator('a[href="/me/panabot"]:visible').click();
  await page.getByRole('heading', { name: 'PanaBot', exact: true }).waitFor();
  const botTabTitles = page.locator('[data-tab-title]:visible').filter({ hasText: /^PanaBot$/ });
  const originalBotTab = await botTabTitles.elementHandle();
  assert(originalBotTab);
  const reopenFromMenu = async (trigger) => {
    await trigger.click();
    await page.getByRole('menuitem', { name: /PanaBot/ }).click();
    await page.waitForURL('app://renderer/me/panabot');
    await page.getByRole('heading', { name: 'PanaBot', exact: true }).waitFor();
    assert.equal(await botTabTitles.count(), 1);
    assert(
      await originalBotTab.evaluate(
        (title) => title.isConnected && title.parentElement.dataset.active === 'true',
      ),
    );
  };
  await page.getByRole('button', { name: 'Enable on this computer' }).click();
  const workspace = page
    .locator('label')
    .filter({ hasText: 'Data workspace' })
    .getByRole('combobox');
  await workspace.getByText('Personal', { exact: true }).waitFor({ timeout: 8000 });
  await workspace.click();
  await page.getByRole('option', { name: 'Demo organization', exact: true }).click();
  await workspace.getByText('Demo organization', { exact: true }).waitFor();
  await workspace.click();
  await page.getByRole('option', { name: 'Personal', exact: true }).click();
  await workspace.getByText('Personal', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Create bot' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Local smoke analyst');
  await page.getByLabel('Instructions', { exact: true }).fill('Summarize the selected table.');
  const form = page
    .locator('form')
    .filter({ has: page.getByRole('heading', { name: 'Create bot' }) });
  await form.getByRole('combobox').click();
  await page.getByText('Local paid model fixture', { exact: true }).click();
  await form.getByRole('button', { name: 'Save' }).click();
  await page.getByLabel('What should the bot do?').waitFor();
  log('opened the sidebar entry, granted consent and created a bot in its own tab');
  const catalog = await invoke(page, 'models', { scope });
  assert(catalog.some((m) => m.id === paidModel));
  const dictation = await getDictationStatus(page, scope);
  assert.equal(typeof dictation.engine, 'boolean');
  assert.equal(dictation.model, false, 'fresh profile unexpectedly contains a voice model');
  log(
    'packaged renderer, preload, consent-scoped native voice status and authenticated model catalog verified',
  );

  const created = await invoke(page, 'snapshot', { scope });
  assert.equal(created.bots.length, 1);
  const botId = created.bots[0].id;
  // The native file picker is the only substituted OS dialog.
  await desktop.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, attachment);
  await page.getByRole('button', { name: 'Attach local file' }).click();
  await page.getByRole('button', { name: 'Remove quarters.csv from this mission' }).waitFor();
  await page.getByLabel('What should the bot do?').fill('Summarize the selected rows.');
  await page.getByRole('button', { name: 'Start mission' }).click();
  await page.getByText(report, { exact: true }).waitFor();
  const initial = await invoke(page, 'snapshot', { scope });
  assert.equal(initial.runs.length, 1);
  assert.equal(initial.attachments[0].name, 'quarters.csv');
  const runId = initial.runs[0].id;
  let snapshot;
  const deadline = Date.now() + 25_000;
  do {
    snapshot = await invoke(page, 'snapshot', { scope });
    if (snapshot.runs[0].status === 'succeeded') break;
    if (['failed', 'blocked', 'needs_review'].includes(snapshot.runs[0].status)) {
      throw new Error('Unexpected terminal mission state: ' + snapshot.runs[0].reason);
    }
    await delay(150);
  } while (Date.now() < deadline);
  assert.equal(snapshot.runs[0].status, 'succeeded');
  assert.equal(snapshot.runs[0].result, report);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, paidModel);
  assert.deepEqual(calls[0].aicoBilling, { source: 'personal' });
  assert(calls[0].messages.some(({ content }) => content.includes('quarters.csv')));
  assert(!JSON.stringify(calls).includes(dir), 'the local filesystem path reached the model');
  const artifact = snapshot.artifacts.find((a) => a.runId === runId);
  assert(artifact);
  const entries = await readdir(profile, { recursive: true });
  const reportPath = entries.find((p) => path.basename(p) === artifact.id + '.txt');
  assert(reportPath);
  assert.equal(await readFile(path.join(profile, reportPath), 'utf8'), report);
  log('one authenticated model call, selected CSV, local report and terminal mission verified');
  const homeTab = page.locator('[data-tab-title]:visible').filter({ hasText: /^Home$/ });
  await homeTab.click();
  await homeEditor.waitFor({ state: 'visible' });
  assert.equal((await homeEditor.innerText()).trim(), 'Preserved local draft');
  await reopenFromMenu(page.getByRole('button', { name: 'Agent', exact: true }));
  await homeTab.click();
  assert.equal((await homeEditor.innerText()).trim(), 'Preserved local draft');
  log('Home mode menu reused the sidebar tab and preserved the original Home draft');
  const recent = page.locator('a[href="' + chatPath + '"]:visible').first();
  await recent.click({ timeout: 12_000 });
  await page.waitForURL('app://renderer' + chatPath);
  await page.getByText(priorMessage, { exact: true }).waitFor({ timeout: 12_000 });
  const topicEditor = page.locator('[contenteditable="true"]:visible').first();
  await topicEditor.click();
  await topicEditor.pressSequentially('Unsent conversation draft', { delay: 12 });
  assert.equal((await topicEditor.innerText()).trim(), 'Unsent conversation draft');
  const originalTopicTab = await page
    .locator('[data-active="true"] > [data-tab-title]:visible')
    .elementHandle();
  assert(originalTopicTab);
  await reopenFromMenu(page.getByText('Agent', { exact: true }).filter({ visible: true }));
  await originalTopicTab.click({ timeout: 9000 });
  await page.waitForURL('app://renderer' + chatPath);
  await page.getByText(priorMessage, { exact: true }).waitFor();
  assert.equal((await topicEditor.innerText()).trim(), 'Unsent conversation draft');
  assert.equal(calls.length, 1);
  log(
    'conversation mode menu reused the same tab and preserved the topic, saved message and unsent draft',
  );
  await close();

  const restarted = await start();
  assert.equal((await invoke(restarted, 'bootstrap')).consent, true);
  const restored = await invoke(restarted, 'snapshot', { scope });
  assert.equal(restored.runs[0].id, runId);
  assert.equal(restored.bots[0].id, botId);
  assert.equal(restored.artifacts[0].id, artifact.id);
  assert.equal(calls.length, 1, 'restart replayed the model call');
  await invoke(restarted, 'setConsent', { enabled: false });
  await assert.rejects(invoke(restarted, 'snapshot', { scope }));
  await assert.rejects(getDictationStatus(restarted, scope));
  log('restart persistence, retained consent, no duplicate charge and revocation verified');
} finally {
  await close();
  gateway.closeAllConnections();
  await new Promise((resolve) => gateway.close(resolve));
  await rm(dir, { force: true, recursive: true });
}
