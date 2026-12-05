import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { PanabotScope } from './bridge';
import { useLiveRun } from './useLiveRun';

const bridge = vi.hoisted(() => ({ progress: vi.fn() }));
vi.mock('./bridge', () => ({ getPanabotBridge: () => bridge }));

const scope: PanabotScope = { organizationId: null, ownerKey: 'owner' };

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('holds the preview until the run snapshot catches up with completion', async () => {
  vi.useFakeTimers();
  const preview = { id: 'run', text: 'Checking the connection.' };
  bridge.progress.mockResolvedValueOnce(preview).mockResolvedValue(null);
  const { rerender, result } = renderHook(({ active }) => useLiveRun(scope, active), {
    initialProps: { active: true },
  });
  await act(async () => {});
  expect(result.current).toEqual(preview);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(350);
  });
  expect(bridge.progress).toHaveBeenCalledTimes(2);
  expect(result.current).toEqual(preview);

  rerender({ active: false });
  expect(result.current).toBeNull();
});
