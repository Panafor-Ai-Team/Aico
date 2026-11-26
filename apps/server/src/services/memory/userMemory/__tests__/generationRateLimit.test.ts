import { afterEach, describe, expect, it, vi } from 'vitest';

import { runMemoryGeneration } from '../generationRateLimit';

afterEach(() => {
  vi.useRealTimers();
});

describe('runMemoryGeneration', () => {
  it('starts two requests per billing scope while other scopes run independently', async () => {
    const gatekeeper = Promise.withResolvers<string>();
    const activityResult = Promise.withResolvers<string>();
    const activity = vi.fn(() => activityResult.promise);
    const context = vi.fn(async () => 'context');
    const first = runMemoryGeneration('personal:user-a', () => gatekeeper.promise);
    const second = runMemoryGeneration('personal:user-a', activity);
    const third = runMemoryGeneration('personal:user-a', context);

    await expect(runMemoryGeneration('personal:user-b', async () => 'other')).resolves.toBe(
      'other',
    );
    expect(activity).toHaveBeenCalledOnce();
    expect(context).not.toHaveBeenCalled();

    gatekeeper.resolve('gatekeeper');
    activityResult.resolve('activity');
    await expect(Promise.all([first, second, third])).resolves.toEqual([
      'gatekeeper',
      'activity',
      'context',
    ]);
    expect(activity).toHaveBeenCalledBefore(context);
  });

  it('pauses a throttled scope, then allows only one request at a time', async () => {
    vi.useFakeTimers();
    const generate = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce({
        headers: new Headers({ 'Retry-After': '5' }),
        status: 429,
      })
      .mockResolvedValueOnce('retried');
    const running = Promise.withResolvers<string>();
    const queued = vi.fn(async () => 'queued');
    const first = runMemoryGeneration('retry', generate);
    const second = runMemoryGeneration('retry', () => running.promise);
    const third = runMemoryGeneration('retry', queued);

    await vi.advanceTimersByTimeAsync(4999);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(queued).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(queued).not.toHaveBeenCalled();

    running.resolve('running');
    await expect(Promise.all([first, second, third])).resolves.toEqual([
      'retried',
      'running',
      'queued',
    ]);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate).toHaveBeenCalledBefore(queued);
  });

  it('brings back the second slot once successful calls clear the throttled period', async () => {
    vi.useFakeTimers();
    const blocked = Promise.withResolvers<void>();
    const throttled = runMemoryGeneration('recover', async () => {
      throw { headers: new Headers({ 'x-should-retry': 'false' }), status: 429 };
    });
    const rejection = expect(throttled).rejects.toMatchObject({ status: 429 });
    const completed = vi.fn(async () => {});
    // One call can already be in flight when the scope is throttled.
    const calls = Array.from({ length: 9 }, () => runMemoryGeneration('recover', completed));
    const firstAfterRecovery = runMemoryGeneration('recover', () => blocked.promise);
    const parallelAfterRecovery = vi.fn(async () => {});
    const secondAfterRecovery = runMemoryGeneration('recover', parallelAfterRecovery);

    await vi.advanceTimersByTimeAsync(2500);
    await rejection;
    await Promise.all(calls);
    await vi.advanceTimersByTimeAsync(0);
    expect(parallelAfterRecovery).toHaveBeenCalledOnce();
    blocked.resolve();
    await Promise.all([firstAfterRecovery, secondAfterRecovery]);
  });

  it('propagates a persistent rate limit and holds later calls until the second cooldown ends', async () => {
    vi.useFakeTimers();
    const error = { error: { status: 429 } };
    const generate = vi.fn<() => Promise<void>>().mockRejectedValue(error);
    const concurrent = Promise.withResolvers<string>();
    const result = expect(runMemoryGeneration('persistent', generate)).rejects.toBe(error);
    const running = runMemoryGeneration('persistent', () => concurrent.promise);
    const queued = vi.fn(async () => 'queued');
    const next = runMemoryGeneration('persistent', queued);

    await vi.advanceTimersByTimeAsync(0);
    concurrent.resolve('running');
    await vi.advanceTimersByTimeAsync(2500);
    await result;
    expect(generate).toHaveBeenCalledTimes(2);
    expect(queued).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2500);
    await expect(running).resolves.toBe('running');
    await expect(next).resolves.toBe('queued');
  });

  it.each([
    { status: 400 },
    { headers: new Headers({ 'x-should-retry': 'false' }), status: 429 },
    { headers: new Headers({ 'Retry-After': '60' }), status: 429 },
  ])('propagates %j without retrying', async (error) => {
    vi.useFakeTimers();
    const generate = vi.fn<() => Promise<void>>().mockRejectedValue(error);

    await expect(runMemoryGeneration('no-retry', generate)).rejects.toBe(error);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
