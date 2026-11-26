import { isRecord } from '@lobechat/utils/object';

const MAX_CONCURRENCY = 2;
const SUCCESSES_TO_RECOVER = 8;
const MIN_RETRY_DELAY_MS = 2000;
const RETRY_JITTER_MS = 500;
const MAX_RETRY_DELAY_MS = 30_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

// The gatekeeper and all extraction layers share the same inference key for
// a billing subject, even when they belong to separate extraction runs.
const queues = new Map<string, MemoryGenerationQueue>();

const getRateLimit = (error: unknown) => {
  if (!isRecord(error)) return;
  const upstream = isRecord(error.error) ? error.error : undefined;
  const status = error.status ?? upstream?.status;
  // Billing releases the failed attempt's hold when the upstream rejected it.
  // Require its HTTP status before starting another billable attempt.
  if (status !== 429 && status !== '429') return;

  const headers = error.headers ?? upstream?.headers;
  const retryAfter = headers instanceof Headers ? headers.get('retry-after') : null;
  const retryAfterMs = retryAfter
    ? /^\d+(?:\.\d+)?$/.test(retryAfter)
      ? Number(retryAfter) * 1000
      : Date.parse(retryAfter) - Date.now()
    : 0;
  const delayMs = Math.max(
    MIN_RETRY_DELAY_MS + Math.random() * RETRY_JITTER_MS,
    Number.isFinite(retryAfterMs) ? retryAfterMs : 0,
  );
  return {
    delayMs,
    shouldRetry:
      delayMs <= MAX_RETRY_DELAY_MS &&
      !(headers instanceof Headers && headers.get('x-should-retry') === 'false'),
  };
};

class MemoryGenerationQueue {
  private readonly pending: (() => Promise<void>)[] = [];
  private inFlight = 0;
  private concurrency = MAX_CONCURRENCY;
  private successfulRequests = 0;
  private resumeAt = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly scope: string) {}

  run<T>(generate: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
      const attempt = async (retried = false) => {
        try {
          signal?.throwIfAborted();
          const result = await generate();
          if (this.concurrency === 1 && Date.now() >= this.resumeAt) {
            this.successfulRequests += 1;
            if (this.successfulRequests >= SUCCESSES_TO_RECOVER) this.concurrency = MAX_CONCURRENCY;
          }
          resolve(result);
        } catch (error) {
          const rateLimit = !signal?.aborted && getRateLimit(error);
          if (rateLimit) {
            this.concurrency = 1;
            this.successfulRequests = 0;
            this.resumeAt = Math.max(this.resumeAt, Date.now() + rateLimit.delayMs);
            if (this.timer) clearTimeout(this.timer);
            this.timer = undefined;
            if (!retried && rateLimit.shouldRetry) {
              this.pending.unshift(() => attempt(true));
              return;
            }
          }
          reject(error);
        } finally {
          this.inFlight -= 1;
          this.dispatch();
        }
      };

      this.pending.push(attempt);
      this.dispatch();
    });
  }

  private dispatch() {
    if (this.timer) {
      if (this.pending.length > 0) this.timer.ref();
      return;
    }

    const wait = this.resumeAt - Date.now();
    if (wait > 0) {
      this.timer = setTimeout(
        () => {
          this.timer = undefined;
          this.dispatch();
        },
        Math.min(wait, MAX_TIMER_DELAY_MS),
      );
      if (this.pending.length === 0) this.timer.unref();
      return;
    }

    while (this.inFlight < this.concurrency && this.pending.length > 0) {
      const attempt = this.pending.shift()!;
      this.inFlight += 1;
      void Promise.resolve().then(attempt);
    }

    if (this.inFlight === 0) queues.delete(this.scope);
  }
}

export const runMemoryGeneration = <T>(
  scope: string,
  generate: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> => {
  let queue = queues.get(scope);
  if (!queue) {
    queue = new MemoryGenerationQueue(scope);
    queues.set(scope, queue);
  }
  return queue.run(generate, signal);
};
