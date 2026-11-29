import { randomUUID } from 'node:crypto';

import { type BrowserWindow, session, WebContentsView } from 'electron';

import type {
  BrowserOwner,
  PanabotBrowserExcerpt,
  PanabotBrowserState,
  PanabotBrowserTarget,
  PanabotViewport,
} from '~common/panabot/browser';

import { browserAddress, browserPartition, canVisit } from './policy';

const configured = new WeakSet<Electron.Session>();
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

function configure(partition: Electron.Session) {
  if (configured.has(partition)) return;
  configured.add(partition);
  partition.setPermissionCheckHandler(() => false);
  partition.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  partition.setDevicePermissionHandler(() => false);
  partition.setDisplayMediaRequestHandler((_request, respond) => respond({}));
  partition.on('will-download', (event) => event.preventDefault());
  partition.webRequest.onBeforeRequest((details, done) => {
    const localAsset = details.resourceType !== 'mainFrame' && /^(?:data|blob):/u.test(details.url);
    done({ cancel: !localAsset && !canVisit(details.url) });
  });
}

export class PanabotBrowserSession {
  readonly id = randomUUID();
  private owner: BrowserOwner = 'human';
  private generation = 0;
  private preview?: { excerpt: PanabotBrowserExcerpt; revision: number };
  private failed = false;
  private navigation = 0;
  private mounted = false;
  private readonly view: WebContentsView;

  constructor(
    private readonly window: BrowserWindow,
    target: PanabotBrowserTarget,
  ) {
    const partition = session.fromPartition(browserPartition(target));
    configure(partition);
    this.view = new WebContentsView({
      webPreferences: {
        allowRunningInsecureContent: false,
        contextIsolation: true,
        devTools: false,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        nodeIntegrationInWorker: false,
        sandbox: true,
        session: partition,
        webSecurity: true,
        webviewTag: false,
      },
    });
    const guest = this.view.webContents;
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
      if (this.owner === 'assistant') event.preventDefault();
    });
    guest.on('before-mouse-event', (event) => {
      if (this.owner === 'assistant') event.preventDefault();
    });
  }

  navigate(value: string) {
    const address = browserAddress(value);
    const navigation = ++this.navigation;
    this.control('human');
    this.generation++;
    this.failed = false;
    void this.view.webContents.loadURL(address.href).catch(() => {
      if (this.navigation === navigation) this.failed = true;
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

  control(owner: BrowserOwner) {
    if (this.owner !== owner) this.generation++;
    this.owner = owner;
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

  layout(bounds: PanabotViewport | null) {
    if (this.window.isDestroyed()) return;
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
    if (!this.view.webContents.isDestroyed())
      this.view.webContents.close({ waitForBeforeUnload: false });
  }
}
