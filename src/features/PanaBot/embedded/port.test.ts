// @vitest-environment happy-dom
import { MessageChannel as NodeChannel } from 'node:worker_threads';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { workspacePort } from './port';

let scope: ReturnType<typeof workspacePort>;
let guest: Window;
let transferred: MessagePort | undefined;
const run = vi.fn(async (_action: unknown): Promise<unknown> => ({ sequence: 4 }));
const ready = (origin: string, source: Window = guest, instance = 'document-one') =>
  window.dispatchEvent(
    new MessageEvent('message', { origin, source, data: { type: 'panabot:ready', instance } }),
  );
function request(data: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    transferred!.onmessage = (e) => resolve(e.data);
    transferred!.postMessage(data);
  });
}
beforeEach(() => {
  vi.stubGlobal('MessageChannel', NodeChannel);
  guest = { postMessage: () => {} } as unknown as Window;
  vi.spyOn(guest, 'postMessage').mockImplementation((...args) => {
    const [message, origin, ports] = args as unknown[] as [unknown, string, Transferable[]];
    expect(origin).toBe('app://panabot');
    if ((message as { type: string }).type === 'panabot:ping') {
      expect(ports).toBeUndefined();
      return;
    }
    expect(message).toEqual({ type: 'panabot:connect' });
    transferred = ports[0] as MessagePort;
  });
  scope = workspacePort({ frame: () => guest, run, connected: () => {}, rendered: () => {} });
});
afterEach(() => {
  scope.close();
  transferred?.close();
  transferred = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  run.mockClear();
});

it('binds only the precise embedded frame window and origin', async () => {
  ready('app://renderer');
  ready('https://panabot');
  ready('null');
  ready('app://panabot', window);
  expect(transferred).toBeUndefined();
  ready('app://panabot');
  await expect(request({ id: 1, type: 'request', action: { type: 'attach' } })).resolves.toEqual({
    id: 1,
    type: 'response',
    result: { sequence: 4 },
  });
  expect(run).toHaveBeenCalledWith({ type: 'attach' });
});

it('accepts dropped file bytes, but never a filesystem path or a workspace override', async () => {
  ready('app://panabot');
  const dropped = { bytes: new Uint8Array([97, 98]), name: 'notes.txt' };
  const attach = (id: number, file: unknown) =>
    request({ action: { dropped: file, type: 'attach' }, id, type: 'request' });

  await expect(attach(1, dropped)).resolves.toMatchObject({ result: { sequence: 4 } });
  expect(run).toHaveBeenCalledWith({ dropped, type: 'attach' });
  await expect(attach(2, { ...dropped, path: '/private' })).resolves.toMatchObject({
    error: 'PANABOT_REQUEST',
  });
  await expect(attach(3, { ...dropped, scope: {} })).resolves.toMatchObject({
    error: 'PANABOT_REQUEST',
  });
  await expect(attach(4, { ...dropped, bytes: 'fake' })).resolves.toMatchObject({
    error: 'PANABOT_REQUEST',
  });
  expect(run).toHaveBeenCalledTimes(1);
});

it('rejects extra scope, unknown actions, invalid command values and repeated request IDs before dispatch', async () => {
  ready('app://panabot');
  for (const [index, action] of [
    { type: 'openPanel', panel: 'system' },
    { type: 'dictate', audio: [0, 1], scope: { ownerKey: 'elsewhere' } },
    { type: 'requestIPC', method: 'shell' },
    { type: 'attach', scope: { ownerKey: 'other' } },
    { type: 'command', command: { type: 'startRun', commandId: 'bad', scope: {} } },
    {
      type: 'command',
      command: {
        type: 'startRun',
        commandId: '0329572e-ddf3-4fcd-a1c7-7782ed11cc92',
        walletOrganizationId: 'other',
      },
    },
    { type: 'saveFileCopy', kind: 'report', id: 'private/file' },
    { type: 'openPanel', panel: 'integrations' },
    { type: 'openConnections', url: 'https://example.test' },
    { type: 'remember', text: '  ' },
    { type: 'remember', text: 'a'.repeat(2001) },
    { type: 'remember', text: 'Shared note', scope: { ownerKey: 'other' } },
    { type: 'usage', scope: { ownerKey: 'other' } },
    { type: 'selectWallet', organizationId: '' },
    { type: 'selectWallet', organizationId: null, scope: { ownerKey: 'other' } },
    { type: 'parityState', scope: { ownerKey: 'other' } },
    { type: 'parityAction', action: { type: 'unknownParityAction' } },
    { type: 'parityAction', action: { type: 'killAll', scope: { ownerKey: 'other' } } },
  ].entries()) {
    const id = index + 1;
    await expect(request({ id, type: 'request', action })).resolves.toEqual({
      id,
      type: 'response',
      error: 'PANABOT_REQUEST',
    });
  }
  expect(run).not.toHaveBeenCalled();
  const accepted = { id: 20, type: 'request', action: { type: 'openPanel', panel: 'device' } };
  await request(accepted);
  await expect(request(accepted)).resolves.toMatchObject({ error: 'PANABOT_REQUEST' });
  expect(run).toHaveBeenCalledTimes(1);
});

it('forwards the explicit memory note with the host-owned scope', async () => {
  ready('app://panabot');
  const action = { type: 'remember', text: 'Shared note' };
  await expect(request({ action, id: 1, type: 'request' })).resolves.toMatchObject({
    result: { sequence: 4 },
  });
  expect(run).toHaveBeenCalledExactlyOnceWith(action);
});

it('forwards valid parityState and parityAction requests to the host', async () => {
  ready('app://panabot');
  const botId = '0329572e-ddf3-4fcd-a1c7-7782ed11cc92';
  const stateAction = { botId, freshMemories: true, includeMemories: false, type: 'parityState' };
  await expect(request({ action: stateAction, id: 1, type: 'request' })).resolves.toEqual({
    id: 1,
    result: { sequence: 4 },
    type: 'response',
  });
  expect(run).toHaveBeenNthCalledWith(1, stateAction);

  const parityAction = {
    action: { level: 'read_and_workspace', type: 'setPermission' },
    botId,
    type: 'parityAction',
  };
  await expect(request({ action: parityAction, id: 2, type: 'request' })).resolves.toEqual({
    id: 2,
    result: { sequence: 4 },
    type: 'response',
  });
  expect(run).toHaveBeenNthCalledWith(2, parityAction);

  const saveMemoryAction = {
    action: { content: 'Unified memory note', kind: 'context', type: 'saveMemory' },
    botId,
    type: 'parityAction',
  };
  await expect(request({ action: saveMemoryAction, id: 3, type: 'request' })).resolves.toEqual({
    id: 3,
    result: { sequence: 4 },
    type: 'response',
  });
  expect(run).toHaveBeenNthCalledWith(3, saveMemoryAction);

  const openMemoryAction = { type: 'openMemory' };
  await expect(request({ action: openMemoryAction, id: 4, type: 'request' })).resolves.toEqual({
    id: 4,
    result: { sequence: 4 },
    type: 'response',
  });
  expect(run).toHaveBeenNthCalledWith(4, openMemoryAction);
});

it('forwards personal and organization wallet selections to the host', async () => {
  ready('app://panabot');
  for (const [index, organizationId] of ['team-wallet', null].entries()) {
    const id = index + 1;
    const agentId = '0329572e-ddf3-4fcd-a1c7-7782ed11cc92';
    const action = {
      organizationId,
      resume: {
        agentId,
        drafts: { [`${agentId}/main`]: { files: [], text: 'Unsent draft' } },
        threads: { [agentId]: 'main' },
      },
      type: 'selectWallet',
    };
    await expect(request({ action, id, type: 'request' })).resolves.toEqual({
      id,
      result: { sequence: 4 },
      type: 'response',
    });
    expect(run).toHaveBeenNthCalledWith(id, action);
  }
});

it('returns a stable failure without exposing host paths', async () => {
  ready('app://panabot');
  run.mockRejectedValueOnce(new Error('File /home/consumer/foo: PANABOT_NOT_FOUND'));
  await expect(request({ id: 1, type: 'request', action: { type: 'attach' } })).resolves.toEqual({
    id: 1,
    type: 'response',
    error: 'PANABOT_NOT_FOUND',
  });
});

it('reactivates the preserved document, deduplicates startup readiness, and publishes a fresh snapshot', async () => {
  const origin = 'app://panabot';
  expect(guest.postMessage).toHaveBeenCalledWith({ type: 'panabot:ping' }, origin);
  ready(origin);
  const firstPort = transferred;
  ready(origin);
  expect(transferred).toBe(firstPort);
  scope.close();
  const connected = vi.fn();
  scope = workspacePort({ frame: () => guest, run, connected, rendered: () => {} });
  expect(guest.postMessage).toHaveBeenLastCalledWith({ type: 'panabot:ping' }, origin);
  ready(origin);
  const resumed = transferred;
  expect(resumed).not.toBe(firstPort);
  ready(origin);
  expect(transferred).toBe(resumed);
  expect(connected).not.toHaveBeenCalled();
  resumed!.postMessage({ type: 'connected' });
  resumed!.postMessage({ type: 'connected' });
  await expect(
    request({ id: 1, type: 'request', action: { type: 'openPanel', panel: 'device' } }),
  ).resolves.toMatchObject({ id: 1, type: 'response', result: { sequence: 4 } });
  expect(connected).toHaveBeenCalledOnce();
  ready(origin, guest, 'document-two');
  expect(transferred).not.toBe(resumed);
  expect(connected).toHaveBeenCalledOnce();
  transferred!.postMessage({ type: 'connected' });
  await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(2));
  firstPort?.close();
  resumed?.close();
});

it('reports rendering once per connected document and ignores readiness from a replaced port', async () => {
  scope.close();
  const origin = 'app://panabot';
  const rendered = vi.fn();
  scope = workspacePort({ connected: () => {}, frame: () => guest, rendered, run });
  ready(origin);
  const firstPort = transferred;
  const barrier = (id: number) => request({ action: { type: 'attach' }, id, type: 'request' });
  firstPort!.postMessage({ type: 'rendered' });
  await barrier(1);
  expect(rendered).not.toHaveBeenCalled();

  firstPort!.postMessage({ type: 'connected' });
  firstPort!.postMessage({ type: 'rendered' });
  firstPort!.postMessage({ type: 'rendered' });
  await barrier(2);
  expect(rendered).toHaveBeenCalledOnce();

  ready(origin, guest, 'document-two');
  transferred!.postMessage({ type: 'connected' });
  firstPort!.postMessage({ type: 'rendered' });
  await barrier(1);
  expect(rendered).toHaveBeenCalledOnce();
  transferred!.postMessage({ type: 'rendered' });
  await barrier(2);
  expect(rendered).toHaveBeenCalledTimes(2);
  firstPort?.close();
});
