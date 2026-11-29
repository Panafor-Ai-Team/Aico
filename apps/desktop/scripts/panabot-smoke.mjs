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
const evidenceDir = process.env.PANABOT_EVIDENCE_DIR;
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
const desktopWalletReads = [];
let walletState = 'funded';
let finishStream;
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
      const request = JSON.parse(Buffer.concat(chunks).toString());
      calls.push(request);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (request.messages.at(-1)?.content === 'What is the project codename?') {
        const first = 'Synthetic signed-in';
        res.write('event: text\ndata: ' + JSON.stringify(first) + '\n\n');
        await new Promise((resolve) => {
          finishStream = resolve;
          res.once('close', resolve);
        });
        if (res.destroyed) return;
        res.write('event: text\ndata: ' + JSON.stringify(report.slice(first.length)) + '\n\n');
      } else {
        res.write('event: text\ndata: ' + JSON.stringify(report) + '\n\n');
      }
      res.end('event: stop\ndata: "stop"\n\n');
      return;
    }
    const outputs = {
      'aiModel.getAiProviderModelList': [
        { displayName: 'Local paid model fixture', id: paidModel },
      ],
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
      const input = JSON.parse(url.searchParams.get('input') || '{}');
      const isBatch = url.searchParams.has('batch');
      const out = names.map((name, index) => {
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
              remainingPi: funded ? '1' : '0',
              remainingUsd: funded ? '0.001000' : '0.000000',
              source: 'personal',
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
  const panabotDraft = page.getByLabel('What should the bot do?');
  await panabotDraft.fill('Keep this PanaBot draft');
  await page.getByRole('tab', { name: 'Schedules', exact: true }).click();
  await page.getByRole('tab', { name: 'Bots', exact: true }).click();
  assert.equal(await panabotDraft.inputValue(), 'Keep this PanaBot draft');
  await page.getByRole('button', { name: 'Archived bots', exact: true }).click();
  await page.getByRole('button', { name: 'Active bots', exact: true }).click();
  assert.equal(await panabotDraft.inputValue(), 'Keep this PanaBot draft');
  log('kept an unsent PanaBot draft across sections and the archived bot list');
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
  walletState = 'stale';
  await page.getByLabel('What should the bot do?').fill('Summarize the selected rows.');
  await page.getByRole('button', { name: 'Start mission' }).click();
  await page.getByText(report, { exact: true }).waitFor({ timeout: 8000 });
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
  assert.deepEqual(
    desktopWalletReads.filter(({ state }) => state === 'stale'),
    [
      { state: 'stale', syncLive: false },
      { state: 'stale', syncLive: true },
    ],
  );
  walletState = 'funded';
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
  const restoredBotTab = restarted
    .locator('[data-tab-title]:visible')
    .filter({ hasText: /^PanaBot$/ });
  await restoredBotTab.or(restarted.locator('a[href="/me/panabot"]:visible')).first().click();
  walletState = 'empty';
  await restarted.getByLabel('What should the bot do?').fill('Check an empty wallet.');
  await restarted.getByRole('button', { name: 'Start mission' }).click();
  await restarted
    .getByText('The personal wallet has no available budget.', { exact: true })
    .waitFor({ timeout: 8000 });
  assert.equal(calls.length, 1, 'an empty wallet dispatched a model request');
  await restarted.getByRole('button', { name: 'Open wallet', exact: true }).click();
  await restarted.waitForURL('app://renderer/me/settings/credits');
  await restoredBotTab.click();
  await restarted.getByText('Check an empty wallet.', { exact: true }).waitFor();
  walletState = 'funded';
  await restarted.getByRole('button', { name: 'Try again', exact: true }).click();
  await restarted.getByText(report, { exact: true }).nth(1).waitFor();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].aicoBilling, { source: 'personal' });
  assert(calls[1].messages.some(({ content }) => content === 'Check an empty wallet.'));
  log(
    'stale wallet recovered, empty wallet never dispatched, and the funded wallet retried the original mission',
  );
  const createConversation = async (name) => {
    await restarted
      .getByRole('button', { name: 'New conversation', exact: true })
      .click({ timeout: 8000 });
    await restarted.getByLabel('Conversation name', { exact: true }).fill(name);
    await restarted.getByRole('button', { name: 'Create conversation', exact: true }).click();
    await restarted.getByRole('button', { name, exact: true, pressed: true }).waitFor();
  };
  const runConversationTurn = async (prompt) => {
    await restarted.getByLabel('What should the bot do?').fill(prompt);
    await restarted.getByRole('button', { name: 'Start mission' }).click();
    await restarted
      .locator('article')
      .filter({ has: restarted.getByText(prompt, { exact: true }) })
      .getByText(report, { exact: true })
      .waitFor({ timeout: 10_000 });
  };
  await createConversation('Quarterly review');
  const inContextDraft = restarted.getByLabel('What should the bot do?');
  await inContextDraft.fill('Retain this while inspecting files');
  await restarted
    .getByRole('button', { name: 'Bot browser', exact: true })
    .click({ timeout: 8000 });
  const browserPanel = restarted.getByRole('complementary', { name: 'Bot browser', exact: true });
  await browserPanel.getByRole('textbox').fill('http://localhost');
  await browserPanel.getByRole('button', { name: 'Open site', exact: true }).click();
  await browserPanel
    .getByRole('alert')
    .getByText('Enter an HTTPS website address with a domain name.')
    .waitFor();
  assert.equal(await inContextDraft.inputValue(), 'Retain this while inspecting files');
  const fixtureUrl = 'https://panabot-fixture.example/';
  const browserText = 'Fixture text selected in the isolated browser.';
  await desktop.evaluate(
    ({ session }, { botId, ownerKey, organizationId, fixtureUrl, browserText }) => {
      const { createHash } = process.getBuiltinModule('node:crypto');
      const digest = createHash('sha256')
        .update(JSON.stringify([ownerKey, organizationId, botId]))
        .digest('hex');
      session.fromPartition('persist:panabot-browser-' + digest).protocol.handle('https', (req) =>
        req.url === fixtureUrl
          ? new Response('<p id="fixture">' + browserText + '</p>', {
              headers: { 'content-type': 'text/html' },
            })
          : new Response('', { status: 404 }),
      );
    },
    { ...scope, botId, browserText, fixtureUrl },
  );
  await browserPanel.getByRole('textbox').fill(fixtureUrl);
  await browserPanel.getByRole('button', { name: 'Open site', exact: true }).click();
  await browserPanel.getByText(fixtureUrl.slice(0, -1), { exact: true }).waitFor();
  await desktop.evaluate(async ({ webContents }, url) => {
    const guest = webContents.getAllWebContents().find((view) => view.getURL() === url);
    if (!guest) throw new Error('The real browser guest never loaded the fixture.');
    await guest.executeJavaScript(`(() => {
      const node = document.getElementById('fixture');
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    })()`);
  }, fixtureUrl);
  await browserPanel.getByRole('button', { name: 'Pass control to PanaBot', exact: true }).click();
  await browserPanel.getByRole('button', { name: 'Preview selected text', exact: true }).click();
  await browserPanel.getByText(browserText, { exact: true }).waitFor();
  await browserPanel
    .getByRole('button', { name: 'Attach to this conversation', exact: true })
    .click();
  await restarted
    .getByRole('button', { name: 'Remove Browser-panabot-fixture.example.txt from this mission' })
    .waitFor();
  await browserPanel.getByRole('button', { name: 'Take back control', exact: true }).click();
  await browserPanel.getByText('You have control', { exact: true }).waitFor();
  await restarted.getByRole('button', { name: 'Files', exact: true }).click();
  const filePanel = restarted.getByRole('complementary', { name: 'Files', exact: true });
  await filePanel.getByLabel('Search files').fill('quarters');
  await filePanel.getByRole('button', { name: 'quarters.csv', exact: true }).click();
  await filePanel
    .getByRole('region', { name: 'File preview', exact: true })
    .getByText(/quarter,amount/)
    .waitFor();
  await filePanel.getByRole('button', { name: 'Attach to this conversation', exact: true }).click();
  await restarted.getByRole('button', { name: 'Remove quarters.csv from this mission' }).waitFor();
  await filePanel.getByLabel('Search files').fill(artifact.name);
  await filePanel.getByRole('button', { name: artifact.name, exact: true }).click();
  await filePanel
    .getByRole('region', { name: 'File preview', exact: true })
    .getByText(report, { exact: true })
    .waitFor();
  assert.equal(await inContextDraft.inputValue(), 'Retain this while inspecting files');
  await filePanel.getByRole('button', { name: 'Close panel', exact: true }).click();
  assert.equal(calls.length, 2, 'opening an inspector or preview dispatched a paid request');
  log(
    'browser guard, file and report previews, and draft attachments work beside the active conversation',
  );
  await runConversationTurn('The project codename is Alder.');
  const draft = restarted.getByLabel('What should the bot do?');
  await draft.fill('What is the project codename?');
  await createConversation('Separate research');
  assert.equal(await draft.inputValue(), '');
  await runConversationTurn('Work on a different project.');
  assert(!calls[3].messages.some(({ content }) => content.includes('codename is Alder')));
  await restarted.getByRole('button', { name: 'Quarterly review', exact: true }).click();
  assert.equal(await draft.inputValue(), 'What is the project codename?');
  await restarted.getByRole('button', { name: 'Start mission' }).click();
  await restarted
    .locator('[data-panabot-live-response]')
    .getByText('Synthetic signed-in', { exact: true })
    .waitFor({ timeout: 10_000 });
  await restarted.getByRole('tab', { name: 'Missions', exact: true }).click();
  await restarted
    .getByRole('region', { name: 'In progress', exact: true })
    .getByRole('button', { name: 'What is the project codename?', exact: true })
    .click();
  await restarted
    .getByRole('button', { name: 'Quarterly review', exact: true, pressed: true })
    .waitFor();
  assert.equal(typeof finishStream, 'function');
  finishStream();
  await restarted
    .locator('article')
    .filter({ has: restarted.getByText('What is the project codename?', { exact: true }) })
    .getByText(report, { exact: true })
    .waitFor();
  log(
    'showed the partial model response and reopened its exact conversation from the active mission queue',
  );
  const context = calls[4].messages;
  assert(
    context.some(
      ({ content, role }) => role === 'user' && content === 'The project codename is Alder.',
    ),
  );
  assert(context.some(({ content, role }) => role === 'assistant' && content === report));
  assert(!context.some(({ content }) => content === 'Work on a different project.'));
  await close();
  const finalPage = await start();
  await finalPage
    .locator('[data-tab-title]:visible')
    .filter({ hasText: /^PanaBot$/ })
    .or(finalPage.locator('a[href="/me/panabot"]:visible'))
    .first()
    .click();
  await finalPage.getByRole('button', { name: 'Quarterly review', exact: true }).click();
  await finalPage.getByText('What is the project codename?', { exact: true }).waitFor();
  assert.equal(
    await finalPage.getByText('Work on a different project.', { exact: true }).count(),
    0,
  );
  assert.equal(calls.length, 5, 'restart sent another model request');
  const lastResponse = finalPage
    .locator('article')
    .filter({ has: finalPage.getByText('What is the project codename?', { exact: true }) })
    .getByText(report, { exact: true });
  for (const [label, element] of [
    ['latest response', lastResponse],
    ['composer', finalPage.getByLabel('What should the bot do?')],
  ]) {
    const unobstructed = await element.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return node.contains(
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
      );
    });
    assert(unobstructed, `The ${label} should be unobstructed when reopening the conversation.`);
  }
  if (evidenceDir) {
    await mkdir(evidenceDir, { recursive: true });
    await finalPage.screenshot({
      animations: 'disabled',
      path: path.join(evidenceDir, 'conversation.png'),
    });
  }
  log('conversation UI, separate drafts and model context survived restart');
  await finalPage.getByRole('tab', { name: 'Workspace tools', exact: true }).click();
  await finalPage.getByRole('button', { name: 'Contacts', exact: true }).click({ timeout: 8000 });
  await finalPage.getByRole('button', { name: 'Add contact', exact: true }).click();
  await finalPage.getByLabel('Name', { exact: true }).fill('Example Contact');
  await finalPage.getByLabel('Company', { exact: true }).fill('Fixture Company');
  await finalPage.getByRole('button', { name: 'Save', exact: true }).click();
  const crm = finalPage.getByRole('table', { name: 'Contacts', exact: true });
  await crm.getByText('Fixture Company', { exact: true }).waitFor();
  const relationship = finalPage
    .locator('label')
    .filter({ hasText: 'Filter by relationship' })
    .getByRole('combobox');
  await relationship.click();
  await finalPage.getByRole('option', { name: 'Customer', exact: true }).click();
  await finalPage.getByText('No matching contacts.', { exact: true }).waitFor();
  await finalPage.getByRole('button', { name: 'Workflows', exact: true }).click();
  await finalPage.getByRole('button', { name: 'Create workflow', exact: true }).click();
  await finalPage.getByLabel('Name', { exact: true }).fill('Conditional project workflow');
  await finalPage
    .getByRole('group', { name: 'Step 1', exact: true })
    .getByLabel('Step instructions')
    .fill('Produce the input for later steps.');
  await finalPage.getByRole('button', { name: 'Add step', exact: true }).click();
  const skip = finalPage.getByRole('group', { name: 'Step 2', exact: true });
  await skip.getByLabel('Step instructions').fill('THIS STEP MUST NEVER DISPATCH.');
  await skip.getByLabel('Run if the previous result contains').fill('a term not in the fixture');
  await finalPage.getByRole('button', { name: 'Add step', exact: true }).click();
  const match = finalPage.getByRole('group', { name: 'Step 3', exact: true });
  await match.getByLabel('Step instructions').fill('Continue from the previous successful step.');
  await match.getByLabel('Run if the previous result contains').fill('completed');
  await finalPage.getByRole('button', { name: 'Save', exact: true }).click();
  await finalPage
    .getByRole('list', { name: 'Workflow canvas', exact: true })
    .getByText(/Only if the result contains/)
    .first()
    .waitFor();
  await finalPage
    .getByLabel('What should the bot do?')
    .fill('Run the conditional project workflow.');
  await finalPage.getByRole('button', { name: 'Run workflow', exact: true }).click();
  await finalPage.getByText('Step 2 · Skipped by condition', { exact: true }).waitFor();
  await finalPage.getByText('Step 3 · Completed', { exact: true }).waitFor();
  assert.equal(calls.length, 7, 'the workflow dispatched a skipped step or did not resume');
  assert(calls[6].messages.at(-1).content.includes(report));
  assert(!JSON.stringify(calls.slice(5)).includes('THIS STEP MUST NEVER DISPATCH.'));
  await finalPage.getByRole('tab', { name: 'Integrations', exact: true }).click();
  await finalPage.getByLabel('Find an app', { exact: true }).fill('Obsidian');
  const availability = finalPage
    .locator('label')
    .filter({ hasText: 'Tool availability' })
    .getByRole('combobox');
  await availability.click();
  await finalPage.getByRole('option', { name: 'Catalog entry only', exact: true }).click();
  await finalPage
    .getByRole('article', { name: 'Obsidian', exact: true })
    .getByText('Catalog entry only')
    .waitFor();
  await availability.click();
  await finalPage.getByRole('option', { name: 'Supports tool discovery', exact: true }).click();
  assert.equal(await finalPage.getByRole('article', { name: 'Obsidian', exact: true }).count(), 0);
  log('CRM table and relationship filter, conditional workflow, and catalog availability passed');
  await finalPage.getByRole('tab', { name: 'Groups', exact: true }).click();
  await finalPage.getByRole('button', { name: 'Create group', exact: true }).click();
  await finalPage.getByLabel('Name', { exact: true }).fill('Research group');
  const saveLibraryItem = finalPage.getByRole('button', { name: 'Save', exact: true });
  assert(await saveLibraryItem.isDisabled(), 'a group without a bot was eligible for save');
  await finalPage.getByRole('checkbox', { name: 'Local smoke analyst', exact: true }).click();
  await saveLibraryItem.click();
  await finalPage.getByText('Research group', { exact: true }).waitFor();

  const skillFile = path.join(dir, 'review-notes.md');
  const skillInstructions = 'Summarize the research findings with their sources.';
  await writeFile(skillFile, `---\nname: Research notes\n---\n${skillInstructions}\n`);
  await desktop.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, skillFile);
  await finalPage.getByRole('tab', { name: 'Skills', exact: true }).click();
  await finalPage.getByRole('button', { name: 'Create skill', exact: true }).click();
  await finalPage.getByRole('button', { name: 'Import SKILL.md', exact: true }).click();
  await finalPage
    .getByText('Review the imported name and instructions, choose the assigned bots, then save.', {
      exact: true,
    })
    .waitFor();
  assert.equal(
    await finalPage
      .getByRole('textbox', { name: 'Skill instructions', exact: true })
      .inputValue({ timeout: 8000 }),
    skillInstructions,
  );
  assert.equal(await finalPage.getByLabel('Name', { exact: true }).inputValue(), 'Research notes');
  await finalPage.getByRole('checkbox', { name: 'Local smoke analyst', exact: true }).click();
  await saveLibraryItem.click();
  await finalPage.getByText('Research notes', { exact: true }).waitFor();

  await finalPage.getByRole('tab', { name: 'Schedules', exact: true }).click();
  await finalPage.getByRole('button', { name: 'Create schedule', exact: true }).click();
  await finalPage.getByLabel('Name', { exact: true }).fill('Daily research');
  await finalPage.getByLabel('What should the bot do?', { exact: true }).fill('Summarize the day.');
  const timezone = finalPage.getByLabel('Time zone (IANA)', { exact: true });
  await timezone.fill('Fixture/NotAZone');
  assert(await saveLibraryItem.isDisabled(), 'an invalid time zone was eligible for save');
  await timezone.fill('Europe/London');
  await saveLibraryItem.click();
  await finalPage.getByText('Daily research', { exact: true }).waitFor();
  const libraryState = await invoke(finalPage, 'snapshot', { scope });
  assert.deepEqual(libraryState.groups.find(({ name }) => name === 'Research group')?.botIds, [
    botId,
  ]);
  assert.deepEqual(libraryState.skills.find(({ name }) => name === 'Research notes')?.botIds, [
    botId,
  ]);
  assert.equal(libraryState.routines.find(({ name }) => name === 'Daily research')?.enabled, false);
  assert.equal(
    calls.length,
    7,
    'saving the library or a disabled schedule triggered a model request',
  );
  log('group selection, skill import and review, and local disabled schedule passed');
  await invoke(finalPage, 'setConsent', { enabled: false });
  await assert.rejects(invoke(finalPage, 'snapshot', { scope }));
  await assert.rejects(getDictationStatus(finalPage, scope));
  log('restart persistence, retained consent, no duplicate charge and revocation verified');
} finally {
  finishStream?.();
  await close();
  gateway.closeAllConnections();
  await new Promise((resolve) => gateway.close(resolve));
  await rm(dir, { force: true, recursive: true });
}
