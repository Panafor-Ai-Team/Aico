// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { useHostDictation } from './useHostDictation';

afterEach(cleanup);

it('only returns text from the active host panel and treats a deliberate close as null', async () => {
  const { result } = renderHook(() => useHostDictation(true));
  let response!: Promise<string | null>;
  act(() => {
    response = result.current.start();
  });
  expect(result.current.open).toBe(true);
  expect(() => result.current.start()).toThrow('PANABOT_VOICE_BUSY');
  act(() => result.current.finish('read the meeting notes'));
  await expect(response).resolves.toBe('read the meeting notes');
  expect(result.current.open).toBe(false);
  act(() => {
    response = result.current.start();
  });
  act(() => result.current.finish(null));
  await expect(response).resolves.toBeNull();
});

it('settles abandoned requests on access loss or unmount and drops stale transcripts', async () => {
  const { result, rerender, unmount } = renderHook(({ enabled }) => useHostDictation(enabled), {
    initialProps: { enabled: true },
  });
  let first!: Promise<string | null>;
  act(() => {
    first = result.current.start();
  });
  const stale = result.current.finish;
  rerender({ enabled: false });
  await expect(first).resolves.toBeNull();
  expect(result.current.open).toBe(false);
  expect(() => result.current.start()).toThrow('PANABOT_UNAVAILABLE');
  rerender({ enabled: true });
  let second!: Promise<string | null>;
  act(() => {
    second = result.current.start();
  });
  act(() => stale('late recording from another scope'));
  expect(result.current.open).toBe(true);
  unmount();
  await expect(second).resolves.toBeNull();
});
