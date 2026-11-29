import { createHash } from 'node:crypto';

import { BrowserWindow, session } from 'electron';

import type { PanabotScope } from '~common/panabot/contracts';

const whatsapp = 'https://web.whatsapp.com/';

export function whatsappPartition(scope: PanabotScope) {
  const key = createHash('sha256')
    .update(JSON.stringify([scope.ownerKey, scope.organizationId]))
    .digest('hex');
  return 'persist:panabot-whatsapp-' + key;
}

function firstParty(url: string) {
  try {
    const target = new URL(url);
    return target.origin === new URL(whatsapp).origin && !target.username && !target.password;
  } catch {
    return false;
  }
}

/** The user operates WhatsApp Web directly. This window has neither a preload nor application IPC. */
export class ScopedWhatsApp {
  private readonly windows = new Map<string, BrowserWindow>();
  private readonly clearing = new Map<string, Promise<void>>();
  private readonly configured = new WeakSet<Electron.Session>();

  private sessionFor(partition: string) {
    const service = session.fromPartition(partition);
    if (!this.configured.has(service)) {
      this.configured.add(service);
      service.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
      service.setPermissionCheckHandler(() => false);
      service.setDevicePermissionHandler(() => false);
      service.on('will-download', (event) => event.preventDefault());
    }
    return service;
  }

  async open(scope: PanabotScope) {
    const partition = whatsappPartition(scope);
    if (this.clearing.has(partition)) throw new Error('PANABOT_CONNECTION_CHANGED');
    const current = this.windows.get(partition);
    if (current && !current.isDestroyed()) {
      current.show();
      current.focus();
      return;
    }
    const service = this.sessionFor(partition);
    const window = new BrowserWindow({
      autoHideMenuBar: true,
      height: 760,
      show: false,
      title: 'WhatsApp',
      width: 1120,
      webPreferences: {
        allowRunningInsecureContent: false,
        contextIsolation: true,
        devTools: false,
        nodeIntegration: false,
        sandbox: true,
        session: service,
        webSecurity: true,
        webviewTag: false,
      },
    });
    this.windows.set(partition, window);
    window.once('closed', () => {
      if (this.windows.get(partition) === window) this.windows.delete(partition);
    });
    window.removeMenu();
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-attach-webview', (event) => event.preventDefault());
    window.webContents.on('will-navigate', (event) => {
      if (event.isMainFrame && !firstParty(event.url)) event.preventDefault();
    });
    window.webContents.on('will-redirect', (event) => {
      if (event.isMainFrame && !firstParty(event.url)) event.preventDefault();
    });
    // Preserve the installed Chromium and OS versions for the site's browser-compatibility checks.
    const defaultAgent = service.getUserAgent();
    const engine = '(KHTML, like Gecko)';
    const prefixEnd = defaultAgent.indexOf(engine);
    if (prefixEnd !== -1) {
      const prefix = defaultAgent.slice(0, prefixEnd + engine.length);
      const products = defaultAgent
        .slice(prefix.length)
        .trim()
        .split(/\s+/)
        .filter((part) => part.startsWith('Chrome/') || part.startsWith('Safari/'));
      if (products.length === 2) window.webContents.setUserAgent([prefix, ...products].join(' '));
    }
    window.show();
    try {
      await window.loadURL(whatsapp);
    } catch {
      if (!window.isDestroyed()) window.destroy();
      throw new Error('PANABOT_PROVIDER_OFFLINE');
    }
  }

  close(scope: PanabotScope) {
    const window = this.windows.get(whatsappPartition(scope));
    if (window && !window.isDestroyed()) window.destroy();
  }

  async clear(scope: PanabotScope) {
    const partition = whatsappPartition(scope);
    const clearing = this.clearing.get(partition);
    if (clearing) return clearing;
    this.close(scope);
    const service = this.sessionFor(partition);
    const clean = (async () => {
      await service.closeAllConnections();
      await service.clearAuthCache();
      await service.clearData();
    })();
    this.clearing.set(partition, clean);
    try {
      await clean;
    } finally {
      this.clearing.delete(partition);
    }
  }
}
