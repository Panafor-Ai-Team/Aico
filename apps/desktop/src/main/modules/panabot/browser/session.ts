import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { type BrowserWindow, session, WebContentsView } from 'electron';

import type {
  BrowserOwner,
  PanabotBrowserExcerpt,
  PanabotBrowserState,
  PanabotBrowserTarget,
  PanabotViewport,
} from '~common/panabot/browser';

import { browserAddress, browserPartition, canVisit } from './policy';
import type { BrowserAutomationHandle, BrowserDownloadInfo, BrowserTabInfo } from './tools';

const configured = new WeakSet<Electron.Session>();
const downloadDirs = new WeakMap<
  Electron.Session,
  { dir: string; records: BrowserDownloadInfo[] }
>();

const selectedPageText = `(() => {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return '';
  if (document.querySelector('input[type=password], input[autocomplete=one-time-code], input[autocomplete^=cc-]')) return '';
  const range = selection.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  const sensitive = 'input, textarea, [contenteditable]:not([contenteditable=false]), form';
  if (!element || element.closest(sensitive) || range.cloneContents().querySelector(sensitive)) return '';
  return selection.toString().trim().slice(0, 6000);
})()`;

const SNAPSHOT_SCRIPT = `(() => {
  const MAX = 250;
  const refs = {};
  let counter = 0;
  const lines = [];
  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  };
  const tagRoles = { A: 'link', BUTTON: 'button', H1: 'heading', H2: 'heading', H3: 'heading', SELECT: 'combobox', SUMMARY: 'button', TEXTAREA: 'textbox' };
  const roleOf = (el) => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    if (el.tagName === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'hidden') return null;
      if (type === 'checkbox' || type === 'radio') return type;
      if (type === 'submit' || type === 'button') return 'button';
      return 'textbox';
    }
    if (el.isContentEditable) return 'textbox';
    return tagRoles[el.tagName] || null;
  };
  const isSensitive = (el) => {
    if (el.tagName !== 'INPUT') return false;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'password') return true;
    if (/(cc-number|cc-csc|cc-exp|current-password|new-password|one-time-code)/i.test(el.getAttribute('autocomplete') || '')) return true;
    return /(password|passwd|pwd|secret|token|otp|cvv|pin)/i.test((el.getAttribute('name') || '') + ' ' + (el.id || ''));
  };
  const nameOf = (el) =>
    (el.getAttribute('aria-label') || el.innerText || (isSensitive(el) ? '' : el.value) || el.placeholder || el.title || el.getAttribute('alt') || '')
      .trim().replaceAll(/\\s+/g, ' ').slice(0, 80);
  const candidates = document.querySelectorAll('a,button,input,select,textarea,summary,h1,h2,h3,[role],[onclick],[contenteditable=true]');
  const seen = new Set();
  for (const el of candidates) {
    if (counter >= MAX) break;
    if (seen.has(el) || !isVisible(el)) continue;
    seen.add(el);
    const role = roleOf(el);
    if (!role || role === 'presentation' || role === 'none') continue;
    const name = nameOf(el);
    if (!name && !['checkbox', 'combobox', 'radio', 'textbox'].includes(role)) continue;
    counter += 1;
    const ref = 'e' + counter;
    refs[ref] = el;
    let line = '- ' + role + ' "' + name + '" [ref=' + ref + ']';
    if (el.disabled) line += ' [disabled]';
    if (role === 'textbox' && el.value) line += isSensitive(el) ? ' [value=<redacted>]' : ' [value="' + String(el.value).slice(0, 40) + '"]';
    if ((role === 'checkbox' || role === 'radio') && el.checked) line += ' [checked]';
    lines.push(line);
  }
  window.__panabotRefs = refs;
  return JSON.stringify({ snapshot: lines.join('\\n'), title: document.title, url: location.href });
})()`;

const READ_PAGE_SCRIPT = `JSON.stringify({
  content: (document.body ? document.body.innerText : '').replaceAll(/\\n{3,}/g, '\\n\\n').slice(0, 14000),
  selectedText: (window.getSelection ? window.getSelection().toString() : '').trim().slice(0, 4000),
  title: document.title,
  url: location.href,
})`;

const clickRefScript = (ref: string) => `((ref) => {
  const el = window.__panabotRefs && window.__panabotRefs[ref];
  if (!el || !el.isConnected) return JSON.stringify({ ok: false, error: 'ref not found — take a new browser_snapshot first' });
  el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  el.click();
  return JSON.stringify({ ok: true, x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) });
})(${JSON.stringify(ref)})`;

const fillRefScript = (ref: string, value: string) => `((ref, text) => {
  const el = window.__panabotRefs && window.__panabotRefs[ref];
  if (!el || !el.isConnected) return JSON.stringify({ ok: false, error: 'ref not found — take a new browser_snapshot first' });
  el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
  el.focus();
  if (el.isContentEditable) {
    el.textContent = text;
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    return JSON.stringify({ ok: true });
  }
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value') && Object.getOwnPropertyDescriptor(proto, 'value').set;
  if (!setter) return JSON.stringify({ ok: false, error: 'element is not fillable' });
  setter.call(el, text);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return JSON.stringify({ ok: true });
})(${JSON.stringify(ref)}, ${JSON.stringify(value)})`;

const selectRefScript = (ref: string, value: string) => `((ref, target) => {
  const el = window.__panabotRefs && window.__panabotRefs[ref];
  if (!el || !el.isConnected || el.tagName !== 'SELECT') return JSON.stringify({ ok: false, error: 'select element not found' });
  const option = Array.from(el.options).find((o) => o.value === target || o.text.trim() === target);
  if (!option) return JSON.stringify({ ok: false, error: 'option not found' });
  el.value = option.value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return JSON.stringify({ ok: true });
})(${JSON.stringify(ref)}, ${JSON.stringify(value)})`;

const scrollScript = (direction: string, amount: number) => `(() => {
  const dx = ${JSON.stringify(direction)} === 'left' ? -${amount} : ${JSON.stringify(direction)} === 'right' ? ${amount} : 0;
  const dy = ${JSON.stringify(direction)} === 'up' ? -${amount} : ${JSON.stringify(direction)} === 'down' ? ${amount} : 0;
  window.scrollBy({ left: dx, top: dy, behavior: 'instant' });
  return JSON.stringify({ ok: true });
})()`;

function configure(partition: Electron.Session, downloadsDir?: string) {
  if (downloadsDir) {
    mkdirSync(downloadsDir, { mode: 0o700, recursive: true });
    if (!downloadDirs.has(partition)) {
      downloadDirs.set(partition, { dir: downloadsDir, records: [] });
    }
  }
  if (configured.has(partition)) return;
  configured.add(partition);
  partition.setPermissionCheckHandler(() => false);
  partition.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  partition.setDevicePermissionHandler(() => false);
  partition.setDisplayMediaRequestHandler((_request, respond) => respond({}));
  partition.on('will-download', (event, item) => {
    const store = downloadDirs.get(partition);
    if (!store || !item) {
      event.preventDefault();
      return;
    }
    const rawName = path
      .basename(item.getFilename() || 'download.bin')
      .replaceAll(/[^\w.-]/gu, '_');
    const savePath = path.join(store.dir, `${Date.now()}-${rawName}`);
    item.setSavePath(savePath);
    item.once('done', (_doneEvent, state) => {
      if (state === 'completed') {
        store.records.unshift({
          completedAt: Date.now(),
          filename: rawName,
          path: savePath,
          size: item.getReceivedBytes(),
          url: item.getURL(),
        });
        if (store.records.length > 50) store.records.length = 50;
      }
    });
  });
  partition.webRequest.onBeforeRequest((details, done) => {
    const localAsset = details.resourceType !== 'mainFrame' && /^(?:data|blob):/u.test(details.url);
    done({ cancel: !localAsset && !canVisit(details.url) });
  });
}

interface TabEntry {
  id: string;
  view: WebContentsView;
}

export class PanabotBrowserSession implements BrowserAutomationHandle {
  readonly id = randomUUID();
  private owner: BrowserOwner = 'human';
  private generation = 0;
  private preview?: { excerpt: PanabotBrowserExcerpt; revision: number };
  private failed = false;
  private navigation = 0;
  private mounted = false;
  private lastBounds: PanabotViewport | null = null;
  private readonly partition: Electron.Session;
  private readonly tabs: TabEntry[] = [];
  private activeTabId: string;

  constructor(
    private readonly window: BrowserWindow,
    target: PanabotBrowserTarget,
    options?: { downloadsDir?: string },
  ) {
    this.partition = session.fromPartition(browserPartition(target));
    configure(this.partition, options?.downloadsDir);
    const initial = this.createTab();
    this.activeTabId = initial.id;
  }

  private get view(): WebContentsView {
    return (this.tabs.find((t) => t.id === this.activeTabId) ?? this.tabs[0]!).view;
  }

  private sendingSyntheticInput = false;

  /**
   * QA B02: set only on an explicit human takeover (handoff or the control
   * IPC), never by the bot's own navigate(). While held, bot page actions
   * refuse to run so the bot cannot change the page mid-review.
   */
  private humanHold = false;

  private assertBotControl() {
    if (this.humanHold) throw new Error('PANABOT_BROWSER_HUMAN_CONTROL');
  }

  /** Called by the tool layer before any page-mutating bot action (QA B02). */
  assertBotMayAct() {
    this.assertBotControl();
  }

  private createTab(): TabEntry {
    const view = new WebContentsView({
      webPreferences: {
        allowRunningInsecureContent: false,
        contextIsolation: true,
        devTools: false,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        nodeIntegrationInWorker: false,
        sandbox: true,
        session: this.partition,
        webSecurity: true,
        webviewTag: false,
      },
    });
    const guest = view.webContents;
    guest.setWindowOpenHandler(() => ({ action: 'deny' }));
    guest.on('will-attach-webview', (event) => event.preventDefault());
    guest.on('will-navigate', (event) => {
      if (!canVisit(event.url)) event.preventDefault();
    });
    guest.on('will-redirect', (event) => {
      if (!canVisit(event.url)) event.preventDefault();
    });
    guest.on('login', (event, _details, _authInfo, callback) => {
      event.preventDefault();
      callback();
    });
    guest.on('did-start-navigation', () => {
      this.generation++;
    });
    guest.on('did-finish-load', () => {
      this.failed = false;
    });
    guest.on('did-fail-load', (_event, code, _description, _url, main) => {
      if (main && code !== -3) this.failed = true;
    });
    guest.on('before-input-event', (event) => {
      if (this.owner === 'assistant' && !this.sendingSyntheticInput) event.preventDefault();
    });
    guest.on('before-mouse-event', (event) => {
      if (this.owner === 'assistant' && !this.sendingSyntheticInput) event.preventDefault();
    });
    if (typeof view.setBounds === 'function') {
      // Give unmounted headless automation tabs a non-zero viewport so
      // browser_snapshot and browser_screenshot work before the UI mounts them.
      view.setBounds(this.lastBounds ?? { height: 800, width: 1280, x: 0, y: 0 });
    }
    const entry = { id: randomUUID(), view };
    this.tabs.push(entry);
    return entry;
  }

  navigate(
    value: string,
  ): Promise<{ failed: boolean; origin: string; title: string; url: string }> {
    const address = browserAddress(value);
    const navigation = ++this.navigation;
    this.control('human');
    this.generation++;
    this.failed = false;
    const loadPromise = this.view.webContents.loadURL(address.href).catch(() => {
      if (this.navigation === navigation) this.failed = true;
    });
    return loadPromise.then(() => {
      const current = this.view.webContents.getURL();
      return {
        failed: this.failed,
        origin: canVisit(current) ? new URL(current).origin : '',
        title:
          typeof this.view.webContents.getTitle === 'function'
            ? this.view.webContents.getTitle()
            : '',
        url: current,
      };
    });
  }

  state(): PanabotBrowserState {
    const guest = this.view.webContents;
    if (guest.isDestroyed()) throw new Error('PANABOT_BROWSER_CLOSED');
    const current = guest.getURL();
    return {
      failed: this.failed,
      id: this.id,
      loading: guest.isLoading(),
      origin: canVisit(current) ? new URL(current).origin : '',
      owner: this.owner,
    };
  }

  control(owner: BrowserOwner, external = false) {
    if (this.owner !== owner) this.generation++;
    this.owner = owner;
    if (external) this.humanHold = owner === 'human';
    if (owner === 'assistant') this.humanHold = false;
    if (owner === 'human' && this.mounted) this.view.webContents.focus();
    return this.state();
  }

  async selection() {
    if (this.owner !== 'assistant') throw new Error('PANABOT_BROWSER_HUMAN_CONTROL');
    const { loading, origin } = this.state();
    if (loading || !origin) throw new Error('PANABOT_BROWSER_NOT_READY');
    const revision = this.generation;
    const text: unknown = await this.view.webContents.executeJavaScriptInIsolatedWorld(999, [
      { code: selectedPageText },
    ]);
    if (revision !== this.generation) throw new Error('PANABOT_BROWSER_STALE');
    if (typeof text !== 'string' || !text) {
      this.preview = undefined;
      throw new Error('PANABOT_BROWSER_NO_SELECTION');
    }
    const prior = this.preview;
    if (
      prior?.revision === revision &&
      prior.excerpt.origin === origin &&
      prior.excerpt.text === text
    )
      return prior.excerpt;
    const excerpt = { origin, text, token: randomUUID() };
    this.preview = { excerpt, revision };
    return excerpt;
  }

  hasReadableSelection() {
    return (
      this.owner === 'assistant' &&
      this.preview?.revision === this.generation &&
      !this.view.webContents.isDestroyed()
    );
  }

  reviewedExcerpt(token: string) {
    if (!this.hasReadableSelection() || !this.preview || this.preview.excerpt.token !== token)
      throw new Error('PANABOT_BROWSER_STALE');
    return this.preview.excerpt;
  }

  private async execJson<T>(code: string): Promise<T> {
    const guest = this.view.webContents;
    if (guest.isDestroyed()) throw new Error('PANABOT_BROWSER_CLOSED');
    const raw = await guest.executeJavaScriptInIsolatedWorld(998, [{ code }]);
    return JSON.parse(String(raw)) as T;
  }

  async snapshot() {
    return this.execJson<{ snapshot: string; title: string; url: string }>(SNAPSHOT_SCRIPT);
  }

  async readPage() {
    return this.execJson<{ content: string; selectedText: string; title: string; url: string }>(
      READ_PAGE_SCRIPT,
    );
  }

  async click(ref: string) {
    this.assertBotControl();
    return this.execJson<{ error?: string; ok: boolean; x?: number; y?: number }>(
      clickRefScript(ref),
    );
  }

  async fill(ref: string, value: string) {
    this.assertBotControl();
    return this.execJson<{ error?: string; ok: boolean }>(fillRefScript(ref, value));
  }

  async selectOption(ref: string, value: string) {
    this.assertBotControl();
    return this.execJson<{ error?: string; ok: boolean }>(selectRefScript(ref, value));
  }

  async pressKey(key: string) {
    this.assertBotControl();
    const guest = this.view.webContents;
    if (guest.isDestroyed()) throw new Error('PANABOT_BROWSER_CLOSED');
    if (typeof guest.sendInputEvent === 'function') {
      this.sendingSyntheticInput = true;
      try {
        guest.sendInputEvent({ keyCode: key, type: 'keyDown' });
        guest.sendInputEvent({ keyCode: key, type: 'keyUp' });
      } finally {
        this.sendingSyntheticInput = false;
      }
    }
    return { ok: true };
  }

  async scroll(direction: 'down' | 'left' | 'right' | 'up', amount: number) {
    return this.execJson<{ ok: boolean }>(scrollScript(direction, amount));
  }

  async waitFor(options: { ms?: number; text?: string }, signal: AbortSignal) {
    const deadline = Date.now() + Math.min(options.ms ?? 3000, 10_000);
    if (!options.text) {
      await delay(Math.min(options.ms ?? 1000, 10_000), undefined, { signal });
      return { found: true };
    }
    const target = options.text;
    while (Date.now() <= deadline) {
      signal.throwIfAborted();
      const page = await this.readPage();
      if (page.content.includes(target)) return { found: true };
      await delay(250, undefined, { signal });
    }
    return { found: false };
  }

  async screenshot() {
    const guest = this.view.webContents;
    if (guest.isDestroyed()) throw new Error('PANABOT_BROWSER_CLOSED');
    const nativeImage = await guest.capturePage();
    const resized =
      nativeImage.getSize().width > 1280 ? nativeImage.resize({ width: 1280 }) : nativeImage;
    return {
      image: 'data:image/png;base64,' + resized.toPNG().toString('base64'),
      title: typeof guest.getTitle === 'function' ? guest.getTitle() : '',
      url: guest.getURL(),
    };
  }

  listTabs(): BrowserTabInfo[] {
    return this.tabs.map((tab) => ({
      active: tab.id === this.activeTabId,
      id: tab.id,
      title:
        typeof tab.view.webContents.getTitle === 'function' ? tab.view.webContents.getTitle() : '',
      url: tab.view.webContents.isDestroyed() ? '' : tab.view.webContents.getURL(),
    }));
  }

  async openTab(url: string): Promise<BrowserTabInfo> {
    if (this.tabs.length >= 12) throw new Error('PANABOT_BROWSER_LIMIT');
    const prev = this.view;
    const next = this.createTab();
    this.activeTabId = next.id;
    if (this.mounted && this.lastBounds && !this.window.isDestroyed()) {
      this.window.contentView.removeChildView(prev);
      next.view.setBounds(this.lastBounds);
      this.window.contentView.addChildView(next.view);
    }
    await this.navigate(url);
    return this.listTabs().find((t) => t.id === next.id)!;
  }

  switchTab(tabId: string): BrowserTabInfo {
    const found = this.tabs.find((t) => t.id === tabId);
    if (!found) throw new Error('PANABOT_NOT_FOUND');
    const prev = this.view;
    this.activeTabId = found.id;
    if (this.mounted && this.lastBounds && !this.window.isDestroyed() && prev !== found.view) {
      this.window.contentView.removeChildView(prev);
      found.view.setBounds(this.lastBounds);
      this.window.contentView.addChildView(found.view);
    }
    return this.listTabs().find((t) => t.id === found.id)!;
  }

  async closeTab(tabId?: string): Promise<BrowserTabInfo[]> {
    if (this.tabs.length <= 1) return this.listTabs();
    const targetId = tabId ?? this.activeTabId;
    const index = this.tabs.findIndex((t) => t.id === targetId);
    if (index < 0) return this.listTabs();
    const [removed] = this.tabs.splice(index, 1);
    if (this.mounted && removed.id === this.activeTabId && !this.window.isDestroyed()) {
      this.window.contentView.removeChildView(removed.view);
    }
    if (!removed.view.webContents.isDestroyed()) {
      removed.view.webContents.close({ waitForBeforeUnload: false });
    }
    if (removed.id === this.activeTabId) {
      this.activeTabId = this.tabs[0]!.id;
      if (this.mounted && this.lastBounds && !this.window.isDestroyed()) {
        this.view.setBounds(this.lastBounds);
        this.window.contentView.addChildView(this.view);
      }
    }
    return this.listTabs();
  }

  listDownloads(): BrowserDownloadInfo[] {
    return [...(downloadDirs.get(this.partition)?.records ?? [])];
  }

  handoffToHuman(reason: string) {
    const state = this.control('human', true);
    return {
      origin: state.origin,
      reason,
      url: this.view.webContents.isDestroyed() ? '' : this.view.webContents.getURL(),
    };
  }

  layout(bounds: PanabotViewport | null) {
    if (this.window.isDestroyed()) return;
    this.lastBounds = bounds;
    if (!bounds) {
      if (this.mounted) this.window.contentView.removeChildView(this.view);
      this.mounted = false;
      return;
    }
    this.view.setBounds(bounds);
    if (!this.mounted) this.window.contentView.addChildView(this.view);
    this.mounted = true;
  }

  close() {
    this.generation++;
    this.navigation++;
    this.layout(null);
    for (const tab of this.tabs) {
      if (!tab.view.webContents.isDestroyed()) {
        tab.view.webContents.close({ waitForBeforeUnload: false });
      }
    }
  }
}
