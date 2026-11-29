import { EventEmitter } from 'node:events';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ScopedWhatsApp, whatsappPartition } from './whatsapp';

const electron = vi.hoisted(() => ({ browser: vi.fn(), session: vi.fn() }));
vi.mock('electron', () => ({
  BrowserWindow: electron.browser,
  session: { fromPartition: electron.session },
}));

function browser() {
  const emitter = new EventEmitter();
  const contents = Object.assign(new EventEmitter(), {
    setUserAgent: vi.fn(),
    setWindowOpenHandler: vi.fn(),
  });
  let dead = false;
  return Object.assign(emitter, {
    destroy: vi.fn(() => {
      dead = true;
      emitter.emit('closed');
    }),
    focus: vi.fn(),
    isDestroyed: () => dead,
    loadURL: vi.fn(async () => undefined),
    removeMenu: vi.fn(),
    show: vi.fn(),
    webContents: contents,
  });
}

function session() {
  return Object.assign(new EventEmitter(), {
    clearAuthCache: vi.fn(async () => undefined),
    clearData: vi.fn(async () => undefined),
    closeAllConnections: vi.fn(async () => undefined),
    getUserAgent: () =>
      'Mozilla/5.0 (Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) PanaChat/1.0 Chrome/144.0 Electron/40.0 Safari/537.36',
    setDevicePermissionHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
  });
}

const account = { organizationId: null, ownerKey: 'private-user' };
const org = { ...account, organizationId: 'private-org' };

describe('manual scoped WhatsApp Web pairing', () => {
  const windows: ReturnType<typeof browser>[] = [];
  const sessions = new Map<string, ReturnType<typeof session>>();
  beforeEach(() => {
    windows.length = 0;
    sessions.clear();
    electron.browser.mockReset().mockImplementation(function () {
      const window = browser();
      windows.push(window);
      return window;
    });
    electron.session.mockReset().mockImplementation((partition: string) => {
      if (!sessions.has(partition)) sessions.set(partition, session());
      return sessions.get(partition);
    });
  });

  it('opens only official WhatsApp Web, isolates Chromium storage from app sessions, and never installs IPC', async () => {
    const wa = new ScopedWhatsApp();
    await wa.open(account);
    await wa.open(account);
    expect(windows).toHaveLength(1);
    expect(windows[0].focus).toHaveBeenCalledOnce();
    expect(windows[0].loadURL).toHaveBeenCalledWith('https://web.whatsapp.com/');
    const { webPreferences } = electron.browser.mock.calls[0][0];
    expect(webPreferences).toMatchObject({
      contextIsolation: true,
      devTools: false,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
    });
    expect(webPreferences).not.toHaveProperty('preload');
    const service = sessions.get(whatsappPartition(account))!;
    expect(webPreferences.session).toBe(service);
    expect(windows[0].webContents.setWindowOpenHandler.mock.calls[0][0]()).toEqual({
      action: 'deny',
    });
    expect(service.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false);
    const callback = vi.fn();
    service.setPermissionRequestHandler.mock.calls[0][0](null, 'media', callback);
    expect(callback).toHaveBeenCalledWith(false);
    const block = vi.fn();
    for (const name of ['will-navigate', 'will-redirect']) {
      windows[0].webContents.emit(name, {
        isMainFrame: true,
        preventDefault: block,
        url: 'https://unknown.invalid/',
      });
      windows[0].webContents.emit(name, {
        isMainFrame: true,
        preventDefault: block,
        url: 'https://web.whatsapp.com/chat',
      });
      windows[0].webContents.emit(name, {
        isMainFrame: true,
        preventDefault: block,
        url: 'about:blank',
      });
    }
    expect(block).toHaveBeenCalledTimes(4);
    expect(windows[0].webContents.setUserAgent.mock.calls[0][0]).not.toContain('Electron');
  });

  it('isolates scope switches and removes sign-in, storage and cache only from the selected partition', async () => {
    const wa = new ScopedWhatsApp();
    await wa.open(account);
    await wa.open(org);
    expect(whatsappPartition(account)).not.toBe(whatsappPartition(org));
    expect(whatsappPartition(account)).not.toContain(account.ownerKey);
    wa.close(account);
    expect(windows[0].destroy).toHaveBeenCalledOnce();
    expect(windows[1].destroy).not.toHaveBeenCalled();
    await wa.open(account);
    expect(windows).toHaveLength(3);
    await wa.clear(account);
    const mine = sessions.get(whatsappPartition(account))!;
    expect(mine.closeAllConnections).toHaveBeenCalledOnce();
    expect(mine.clearData).toHaveBeenCalledOnce();
    expect(sessions.get(whatsappPartition(org))!.clearData).not.toHaveBeenCalled();
    expect(windows[1].destroy).not.toHaveBeenCalled();
  });

  it('prevents reopening a partition while its sign-in data is being erased', async () => {
    const wa = new ScopedWhatsApp();
    await wa.open(account);
    const pause = Promise.withResolvers<void>();
    sessions.get(whatsappPartition(account))!.clearData.mockReturnValueOnce(pause.promise);
    const clearing = wa.clear(account);
    await expect(wa.open(account)).rejects.toThrow('PANABOT_CONNECTION_CHANGED');
    await wa.open(org);
    pause.resolve();
    await clearing;
    await wa.open(account);
    expect(windows).toHaveLength(3);
  });
});
