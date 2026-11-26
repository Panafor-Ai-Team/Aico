import { isRecord } from '@lobechat/utils/object';
import { delay } from 'es-toolkit';

const MIN_RETRY_DELAY_MS = 2000;
const RETRY_JITTER_MS = 500;
const MAX_RETRY_DELAY_MS = 30_000;

// The gatekeeper and all extraction layers share the same inference key for
// a billing subject, even when they belong to separate extraction runs.
const pendingByScope = new Map<string, Promise<void>>();

const getRetryDelay = (error: unknown) => {
  if (!isRecord(error)) return;
  const upstream = isRecord(error.error) ? error.error : undefined;
  const status = error.status ?? upstream?.status;
  // Billing releases the failed attempt's hold when the upstream rejected it.
  // Require its HTTP status before starting another billable attempt.
  if (status !== 429 && status !== '429') return;

  const headers = error.headers ?? upstream?.headers;
  if (headers instanceof Headers && headers.get('x-should-retry') === 'false') return;
  const retryAfter = headers instanceof Headers ? headers.get('retry-after') : null;
  const retryAfterMs = retryAfter
    ? /^\d+(?:\.\d+)?$/.test(retryAfter)
      ? Number(retryAfter) * 1000
      : Date.parse(retryAfter) - Date.now()
    : 0;
  const delay = Math.max(
    MIN_RETRY_DELAY_MS + Math.random() * RETRY_JITTER_MS,
    Number.isNaN(retryAfterMs) ? 0 : retryAfterMs,
  );
  return delay <= MAX_RETRY_DELAY_MS ? delay : undefined;
};

export const runMemoryGeneration = async <T>(
  scope: string,
  generate: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> => {
  const previous = pendingByScope.get(scope);
  const { promise, resolve } = Promise.withResolvers<void>();
  pendingByScope.set(scope, promise);

  try {
    await previous;
    signal?.throwIfAborted();
    return await generate();
  } catch (error) {
    const retryDelay = getRetryDelay(error);
    if (retryDelay === undefined) throw error;

    // The SDK already retries. Give it one more attempt after a longer pause
    // while keeping queued requests for this scope from starting in the gap.
    await delay(retryDelay, { signal });
    return await generate();
  } finally {
    if (pendingByScope.get(scope) === promise) pendingByScope.delete(scope);
    resolve();
  }
};
