import type { IpcMainInvokeEvent, WebContents, WebFrameMain } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import type { App } from '@/core/App';
import { runWithIpcContext } from '@/utils/ipc/base';

import PanabotCtr from '../PanabotCtr';

vi.mock('electron', () => ({ app: {}, ipcMain: { handle: vi.fn() } }));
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
});
