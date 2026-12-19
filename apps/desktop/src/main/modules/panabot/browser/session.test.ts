import { EventEmitter } from 'node:events';

import type { BrowserWindow } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PanabotBrowserSession } from './session';

const runtime = vi.hoisted(() => ({ create: vi.fn(), fromPartition: vi.fn() }));
vi.mock('electron', () => ({
  session: { fromPartition: runtime.fromPartition },
  WebContentsView: class {
    constructor(options: unknown) {
      return runtime.create(options);
    }
  },
}));

function browserFixture() {
  const view = {
    setBounds: vi.fn(),
    webContents: Object.assign(new EventEmitter(), {
      close: vi.fn(),
      executeJavaScriptInIsolatedWorld: vi.fn(),
      focus: vi.fn(),
      getURL: () => 'https://site.test/ordinary',
      isDestroyed: () => false,
      isLoading: () => false,
      loadURL: vi.fn(async () => {}),
      setWindowOpenHandler: vi.fn(),
    }),
  };
  const partition = Object.assign(new EventEmitter(), {
    setDevicePermissionHandler: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    webRequest: { onBeforeRequest: vi.fn() },
  });
  runtime.create.mockReturnValue(view);
  runtime.fromPartition.mockReturnValue(partition);
  const window = {
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    isDestroyed: () => false,
  };
  const session = new PanabotBrowserSession(window as unknown as BrowserWindow, {
    botId: 'bot',
    scope: { organizationId: 'org', ownerKey: 'owner' },
  });
  return { guest: view.webContents, partition, session, view, window };
}

beforeEach(() => vi.clearAllMocks());
describe('isolated native PanaBot sessions', () => {
  it('creates a sandboxed guest and rejects permission, popup and download requests', () => {
    const { guest, partition } = browserFixture();
    expect(runtime.create.mock.calls[0][0].webPreferences).toMatchObject({
      contextIsolation: true,
      devTools: false,
      nodeIntegration: false,
      sandbox: true,
      session: partition,
      webSecurity: true,
      webviewTag: false,
    });
    expect(runtime.create.mock.calls[0][0].webPreferences).not.toHaveProperty('preload');
    expect(guest.setWindowOpenHandler.mock.calls[0][0]()).toEqual({ action: 'deny' });
    expect(partition.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false);
    const respond = vi.fn();
    partition.setPermissionRequestHandler.mock.calls[0][0](guest, 'media', respond);
    expect(respond).toHaveBeenCalledWith(false);
    const event = { preventDefault: vi.fn() };
    partition.emit('will-download', event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it('reads only on explicit handoff and rejects an in-flight excerpt after human takeover', async () => {
    const { guest, session } = browserFixture();
    session.navigate('https://site.test/');
    await expect(session.selection()).rejects.toThrow('PANABOT_BROWSER_HUMAN_CONTROL');
    expect(guest.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
    session.control('assistant');
    const humanInput = { preventDefault: vi.fn() };
    guest.emit('before-input-event', humanInput);
    expect(humanInput.preventDefault).toHaveBeenCalledOnce();
    let finish!: (value: string) => void;
    guest.executeJavaScriptInIsolatedWorld.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = session.selection();
    session.control('human');
    finish('Selected fixture excerpt');
    await expect(pending).rejects.toThrow('PANABOT_BROWSER_STALE');
    guest.emit('before-input-event', humanInput);
    expect(humanInput.preventDefault).toHaveBeenCalledOnce();
    session.control('assistant');
    guest.executeJavaScriptInIsolatedWorld.mockResolvedValue('Verified excerpt');
    const preview = await session.selection();
    expect(preview).toMatchObject({
      origin: 'https://site.test',
      text: 'Verified excerpt',
    });
    expect(session.reviewedExcerpt(preview.token)).toBe(preview);
    expect(session.hasReadableSelection()).toBe(true);
    session.control('human');
    expect(session.hasReadableSelection()).toBe(false);
    expect(() => session.reviewedExcerpt(preview.token)).toThrow('PANABOT_BROWSER_STALE');
  });

  it('QA B02: bot page actions refuse to run while the human holds control', async () => {
    const { guest, session } = browserFixture();
    guest.executeJavaScriptInIsolatedWorld.mockResolvedValue('{"ok":true}');

    // Ordinary bot flow (navigate flips owner to human internally) still works.
    await session.navigate('https://site.test/');
    await expect(session.click('e1')).resolves.toEqual({ ok: true });

    // Explicit handoff: the bot must not change the page mid-review.
    session.handoffToHuman('please review the form');
    await expect(session.click('e1')).rejects.toThrow('PANABOT_BROWSER_HUMAN_CONTROL');
    await expect(session.fill('e1', 'x')).rejects.toThrow('PANABOT_BROWSER_HUMAN_CONTROL');

    // Handing control back re-enables bot actions.
    session.control('assistant', true);
    await expect(session.click('e1')).resolves.toEqual({ ok: true });
  });

  it('mounts once and detaches the native view before closing it', () => {
    const { guest, session, view, window } = browserFixture();
    const bounds = { height: 100, width: 100, x: 20, y: 20 };
    session.layout(bounds);
    session.layout(bounds);
    expect(window.contentView.addChildView).toHaveBeenCalledExactlyOnceWith(view);
    session.close();
    expect(window.contentView.removeChildView).toHaveBeenCalledExactlyOnceWith(view);
    expect(guest.close).toHaveBeenCalledWith({ waitForBeforeUnload: false });
  });
});
