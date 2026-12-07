import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PanabotBridge, PanabotCommand, PanabotScope, PanabotSnapshot } from './bridge';
import { useLocalWorkspace } from './useLocalWorkspace';

const bridge = vi.hoisted(() => ({
  events: vi.fn(),
  send: vi.fn<PanabotBridge['send']>(),
  snapshot: vi.fn(),
}));
vi.mock('./bridge', () => ({ getPanabotBridge: () => bridge }));
const empty: PanabotSnapshot = {
  artifacts: [],
  attachments: [],
  bots: [],
  contacts: [],
  groups: [],
  routines: [],
  runs: [],
  sequence: 0,
  skills: [],
  threads: [],
  workflows: [],
};
const scope: PanabotScope = { organizationId: null, ownerKey: 'owner' };

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('local workspace delivery', () => {
  it('reuses a command ID after an ambiguous IPC reply but creates a fresh ID after success', async () => {
    bridge.snapshot.mockResolvedValue(empty);
    bridge.send.mockRejectedValueOnce(new Error('IPC interrupted')).mockResolvedValue(empty);
    const { result } = renderHook(() => useLocalWorkspace(scope));
    await waitFor(() => expect(result.current.snapshot).toEqual(empty));
    const input = { botId: 'bot', prompt: 'summarize', type: 'startRun' } as const;
    for (let i = 0; i < 3; i++)
      await act(async () => {
        await result.current.send(input);
      });
    const ids = bridge.send.mock.calls.map(([params]) => params.command.commandId);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[1]).not.toBe(ids[2]);
  });

  it('rejects stale snapshots and commands from an unmounted workspace', async () => {
    bridge.snapshot.mockResolvedValue(empty);
    bridge.send.mockResolvedValue({ ...empty, sequence: 5 });
    const { result, unmount } = renderHook(() => useLocalWorkspace(scope));
    await waitFor(() => expect(result.current.snapshot).toEqual(empty));
    const input = { id: 'run', type: 'cancelRun' } as const satisfies Omit<
      Extract<PanabotCommand, { type: 'cancelRun' }>,
      'commandId'
    >;
    await act(async () => {
      await result.current.send(input);
      await result.current.refresh();
    });
    expect(result.current.snapshot?.sequence).toBe(5);
    const stale = result.current.send;
    unmount();
    await stale(input);
    expect(bridge.send).toHaveBeenCalledTimes(1);
  });

  it('keeps org workspace snapshot visible on transient network errors but clears it on PANABOT_SCOPE_DENIED', async () => {
    const orgScope: PanabotScope = { organizationId: 'acme', ownerKey: 'owner' };
    bridge.snapshot.mockResolvedValueOnce(empty);
    bridge.events.mockRejectedValueOnce(new Error('PANABOT_UNAVAILABLE'));
    const { result } = renderHook(() => useLocalWorkspace(orgScope));
    await waitFor(() => expect(result.current.snapshot).toEqual(empty));

    bridge.snapshot.mockRejectedValueOnce(new Error('PANABOT_UNAVAILABLE'));
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.snapshot).toEqual(empty);
    expect(result.current.error).toBe('error.load');

    bridge.snapshot.mockRejectedValueOnce(new Error('PANABOT_SCOPE_DENIED'));
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.snapshot).toBeUndefined();
  });
});
