import { EventEmitter } from 'node:events';

import type { IpcMainInvokeEvent, WebContents, WebFrameMain } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import type { App } from '@/core/App';
import { runWithIpcContext } from '@/utils/ipc/base';

import PanabotCtr, { isStopShortcutInput } from '../PanabotCtr';

const electronMocks = vi.hoisted(() => ({
  app: {
    off: vi.fn(),
    on: vi.fn(),
  },
  globalShortcut: {
    register: vi.fn(() => true),
    unregister: vi.fn(),
  },
  webContentsList: [] as EventEmitter[],
}));

vi.mock('electron', () => ({
  app: electronMocks.app,
  globalShortcut: electronMocks.globalShortcut,
  ipcMain: { handle: vi.fn() },
  webContents: { getAllWebContents: () => electronMocks.webContentsList },
}));
vi.mock('../RemoteServerConfigCtr', () => ({ default: class RemoteServerConfigCtr {} }));

describe('PanaBot trusted IPC caller', () => {
  const frame = { url: 'app://renderer/' } as WebFrameMain;
  const main = { mainFrame: frame } as WebContents;
  const controller = new PanabotCtr({
    browserManager: { getMainWindow: () => ({ webContents: main }) },
  } as App);
  const check = (sender: WebContents, senderFrame: WebFrameMain) =>
    runWithIpcContext(
      {
        event: { senderFrame } as IpcMainInvokeEvent,
        sender,
      },
      () => controller.assertCaller(),
    );

  it('accepts the main application frame and rejects guest windows, remote pages and nested app frames', () => {
    expect(() => check(main, frame)).not.toThrow();
    expect(() => controller.assertCaller()).toThrow('PANABOT_UNTRUSTED_CALLER');
    expect(() => check({ mainFrame: frame } as WebContents, frame)).toThrow(
      'PANABOT_UNTRUSTED_CALLER',
    );
    expect(() => check(main, { url: 'app://renderer/' } as WebFrameMain)).toThrow(
      'PANABOT_UNTRUSTED_CALLER',
    );
    const original = frame.url;
    try {
      Object.assign(frame, { url: 'https://outside.example/' });
      expect(() => check(main, frame)).toThrow('PANABOT_UNTRUSTED_CALLER');
    } finally {
      Object.assign(frame, { url: original });
    }
  });

  it('killAll parityAction succeeds without throwing PANABOT_WORKSPACE_CLOSED after abortScope', async () => {
    const scope = { organizationId: null, ownerKey: 'a'.repeat(64) };
    const abortScope = vi.fn();
    const authorize = vi.fn(async () => {});
    const fakeRuntime = {
      abortScope,
      model: { authorize },
    };
    const ctr = new PanabotCtr({
      browserManager: { getMainWindow: () => ({ webContents: main }) },
    } as App);
    Object.assign(ctr, { loading: Promise.resolve(fakeRuntime), runtime: fakeRuntime });

    const res = await runWithIpcContext(
      { event: { senderFrame: frame } as IpcMainInvokeEvent, sender: main },
      () => ctr.parityAction({ action: { type: 'killAll' }, scope }),
    );
    expect(res).toEqual({ ok: true });
    expect(authorize).toHaveBeenCalledWith(scope);
    expect(abortScope).toHaveBeenCalledWith(scope, 'PANABOT_KILLED');
  });

  it('matches only non-repeating Shift+Escape keyDown for emergency desktop stop', () => {
    const base = {
      alt: false,
      code: 'Escape',
      control: false,
      isAutoRepeat: false,
      key: 'Escape',
      meta: false,
      shift: true,
      type: 'keyDown',
    };
    expect(isStopShortcutInput(base)).toBe(true);
    expect(isStopShortcutInput({ ...base, shift: false })).toBe(false);
    expect(isStopShortcutInput({ ...base, control: true })).toBe(false);
    expect(isStopShortcutInput({ ...base, alt: true })).toBe(false);
    expect(isStopShortcutInput({ ...base, type: 'keyUp' })).toBe(false);
    expect(isStopShortcutInput({ ...base, isAutoRepeat: true })).toBe(false);
  });

  it('stops desktop control via webContents before-input-event on Shift+Escape and cleans up listeners', async () => {
    electronMocks.globalShortcut.register.mockClear();
    electronMocks.globalShortcut.unregister.mockClear();
    const wc = Object.assign(new EventEmitter(), { isDestroyed: () => false });
    electronMocks.webContentsList.splice(0, electronMocks.webContentsList.length, wc);

    const ctr = new PanabotCtr({
      browserManager: { getMainWindow: () => ({ webContents: main }) },
    } as App);

    const ac = new AbortController();
    const stop = vi.fn(() => ac.abort());
    const fakeSession = {
      botId: 'bot-1',
      scope: { organizationId: null, ownerKey: 'a'.repeat(64) },
      signal: ac.signal,
      start: vi.fn(async () => {}),
      stop,
      tools: [{ function: { description: '', name: 'click', parameters: {} }, type: 'function' }],
    };

    await (
      ctr as unknown as { openComputer: (session: typeof fakeSession) => Promise<unknown> }
    ).openComputer(fakeSession);

    expect(electronMocks.globalShortcut.register).toHaveBeenCalledWith(
      'Shift+Escape',
      expect.any(Function),
    );
    expect(wc.listenerCount('before-input-event')).toBe(1);

    const preventDefault = vi.fn();
    wc.emit(
      'before-input-event',
      { preventDefault },
      {
        alt: false,
        code: 'Escape',
        control: false,
        isAutoRepeat: false,
        key: 'Escape',
        meta: false,
        shift: true,
        type: 'keyDown',
      },
    );

    expect(preventDefault).toHaveBeenCalledOnce();
    await new Promise((resolve) => setImmediate(resolve));

    expect(stop).toHaveBeenCalledOnce();
    expect(electronMocks.globalShortcut.unregister).toHaveBeenCalledWith('Shift+Escape');
    expect(wc.listenerCount('before-input-event')).toBe(0);
    electronMocks.webContentsList.splice(0, electronMocks.webContentsList.length);
  });
});
