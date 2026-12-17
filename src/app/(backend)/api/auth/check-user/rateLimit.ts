/**
 * In-process sliding-window limiter for the public check-user oracle (AUTH-001).
 * Not a substitute for edge/WAF limits, but stops unbounded enumeration on a single node.
 */

export type CheckUserRateLimitOptions = {
  max: number;
  windowMs: number;
};

const DEFAULT_OPTIONS: CheckUserRateLimitOptions = {
  max: 10,
  windowMs: 60_000,
};

const hitsByKey = new Map<string, number[]>();

export const consumeCheckUserRateLimit = (
  key: string,
  options: CheckUserRateLimitOptions = DEFAULT_OPTIONS,
): boolean => {
  const now = Date.now();
  const windowStart = now - options.windowMs;
  // Bound memory: drop keys whose hits have all aged out once the map grows.
  if (hitsByKey.size > 5000) {
    for (const [k, hits] of hitsByKey) {
      if (hits.every((ts) => ts <= windowStart)) hitsByKey.delete(k);
    }
  }
  const recent = (hitsByKey.get(key) ?? []).filter((ts) => ts > windowStart);

  if (recent.length >= options.max) {
    hitsByKey.set(key, recent);
    return false;
  }

  recent.push(now);
  hitsByKey.set(key, recent);
  return true;
};

/** Test-only helper — clears the in-memory window. */
export const resetCheckUserRateLimitForTests = () => {
  hitsByKey.clear();
};

/**
 * Client address for rate-limit keys. Behind the app's nginx proxy the real
 * client IP is appended as the LAST `x-forwarded-for` hop; earlier hops are
 * client-supplied and spoofable, so the first hop must never be trusted.
 */
export const clientKeyFromRequest = (req: Request): string => {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const hops = forwarded
      .split(',')
      .map((hop) => hop.trim())
      .filter(Boolean);
    const last = hops.at(-1);
    if (last) return last;
  }
  return req.headers.get('x-real-ip')?.trim() || 'anonymous';
};
