import { afterEach, describe, expect, it, vi } from 'vitest';

import { runMemoryGeneration } from '../generationRateLimit';

afterEach(() => {
  vi.useRealTimers();
});

describe('runMemoryGeneration', () => {
  it('serializes requests for the same billing scope and lets another scope run', async () => {
    const gatekeeper = Promise.withResolvers<string>();
    const activity = vi.fn(async () => 'activity');
    const context = vi.fn(async () => 'context');
    const first = runMemoryGeneration('personal:user-a', () => gatekeeper.promise);
    const second = runMemoryGeneration('personal:user-a', activity);
    const third = runMemoryGeneration('personal:user-a', context);

    await expect(runMemoryGeneration('personal:user-b', async () => 'other')).resolves.toBe(
      'other',
    );
    expect(activity).not.toHaveBeenCalled();
    expect(context).not.toHaveBeenCalled();

    gatekeeper.resolve('gatekeeper');
    await expect(Promise.all([first, second, third])).resolves.toEqual([
      'gatekeeper',
      'activity',
      'context',
    ]);
    expect(activity).toHaveBeenCalledBefore(context);
  });

  it('honors Retry-After before retrying and keeps the next request queued', async () => {
    vi.useFakeTimers();
    const generate = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce({
        headers: new Headers({ 'Retry-After': '5' }),
        status: 429,
      })
      .mockResolvedValueOnce('retried');
    const queued = vi.fn(async () => 'queued');
    const first = runMemoryGeneration('shared', generate);
    const second = runMemoryGeneration('shared', queued);

    await vi.advanceTimersByTimeAsync(4999);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(queued).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await expect(Promise.all([first, second])).resolves.toEqual(['retried', 'queued']);
  });

  it('propagates a persistent rate limit and releases the queue after one retry', async () => {
    vi.useFakeTimers();
    const error = { error: { status: 429 } };
    const generate = vi.fn<() => Promise<void>>().mockRejectedValue(error);
    const result = expect(runMemoryGeneration('shared', generate)).rejects.toBe(error);
    const next = runMemoryGeneration('shared', async () => 'queued');

    await vi.advanceTimersByTimeAsync(2500);
    await result;
    expect(generate).toHaveBeenCalledTimes(2);
    await expect(next).resolves.toBe('queued');
  });

  it.each([
    { status: 400 },
    { headers: new Headers({ 'x-should-retry': 'false' }), status: 429 },
    { headers: new Headers({ 'Retry-After': '60' }), status: 429 },
  ])('propagates %j without retrying', async (error) => {
    const generate = vi.fn<() => Promise<void>>().mockRejectedValue(error);

    await expect(runMemoryGeneration('shared', generate)).rejects.toBe(error);
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
