import {
  assertManagedIssuer,
  isPanaken,
  isPanakenKey,
  PANAKEN_CREDITS_PER_USD,
  PANAKEN_ORIGIN,
} from '@lobechat/const/panaken';
import { mapCheapVibeCodeModelCard } from '@lobechat/model-runtime';
import type { ChatModelCard } from '@lobechat/types';

import { aicoEnv } from '@/envs/aico';

import type { CreateManagedKeyResult, ManagedKeyInfo, ManagedProviderClient } from './types';

/**
 * CheapVibeCode managed-provider client.
 *
 * What CVC offers (see `docs/aico/CHEAPVIBECODE_PROVIDER_PROBE.md`):
 * `POST /v1/keys` creates, `GET /v1/balance` reports the calling key's remaining
 * allowance, `GET /v1/models` lists the catalog, and `POST /v1/keys/edit` (reseller
 * API, 2026-09) freezes, unfreezes, resizes or deletes a key. Edit authenticates
 * with the primary key but names its target by the target's *plaintext secret*,
 * never by id, so every caller must hold the key it wants to change.
 *
 * `capabilities.revoke` is true (freeze + delete). `updateLimit` stays false:
 * CVC has no absolute "set limit" — `token_limit` may only go down and
 * `additional_tokens` is a non-idempotent delta — so limits change through
 * {@link ManagedProviderClient.resizeKey}, which reads the live limit first and
 * sizes the delta from that, never from a stored figure. Every edit answers
 * with the key's `meta` (`token_limit`, `tokens_used`, `is_active`); a same-state
 * `active` edit is the idempotent way to read it. There is still no list of
 * keys, and `nativePeriodicLimits` is false.
 *
 * Never treat `POST /v1/keys` as an upsert: it ignores unknown fields and always
 * creates. A probe that posted `{id, is_active: false}` hoping to disable a key
 * minted a brand new one with `token_limit: null` — unlimited, and unrevokable.
 */

/**
 * CVC refuses `POST /v1/keys` with 409 `api_key_count_limit_exceeded` once the
 * account holds its maximum number of keys. Retrying does not clear it; deleting
 * retired keys or CVC support does. Carried across the control-plane hop as
 * {@link MANAGED_KEY_CAPACITY}.
 */
export const MANAGED_KEY_CAPACITY = 'managed_key_capacity';
/** Control-plane error body for {@link CheapVibeCodeAmbiguousEditError}. */
export const EDIT_OUTCOME_UNKNOWN = 'edit_outcome_unknown';
const CVC_KEY_LIMIT_CODE = 'api_key_count_limit_exceeded';

export class ManagedKeyCapacityError extends Error {
  readonly code = MANAGED_KEY_CAPACITY;

  constructor() {
    super('CheapVibeCode key-count limit reached');
    this.name = 'ManagedKeyCapacityError';
  }
}

export const isManagedKeyCapacityError = (error: unknown): error is ManagedKeyCapacityError =>
  (error as { code?: unknown } | null)?.code === MANAGED_KEY_CAPACITY;

/**
 * A non-2xx CVC answer. The message keeps the `CheapVibeCode API <status>` shape
 * that `managedErrorStatus` parses; `code` is CVC's machine-readable
 * `error.code` when the body had one. The body itself is never carried.
 */
/** The `error` field of a control-plane proxy error body, if it has one. */
const parseProxyErrorCode = (body: string): string | null => {
  try {
    const code = (JSON.parse(body) as { error?: unknown }).error;
    return typeof code === 'string' ? code : null;
  } catch {
    return null;
  }
};

export class CheapVibeCodeApiError extends Error {
  constructor(
    readonly status: number,
    statusText: string,
    readonly code: string | null,
  ) {
    super(`CheapVibeCode API ${status}: ${statusText}`);
    this.name = 'CheapVibeCodeApiError';
  }
}

/**
 * A key edit whose outcome is unknown: the request may have reached CVC, but no
 * answer came back (network failure or 5xx). Never retried automatically — CVC's
 * guidance is that a repeated mutation may apply twice.
 */
export class CheapVibeCodeAmbiguousEditError extends Error {
  constructor(readonly status: number | null) {
    super(`CheapVibeCode key edit outcome unknown${status ? ` (${status})` : ''}`);
    this.name = 'CheapVibeCodeAmbiguousEditError';
  }
}

/** Reads CVC's `{"error": {"code": ...}}` envelope; `null` when absent. */
const readErrorCode = (body: string): string | null => {
  try {
    const code = (JSON.parse(body) as { error?: { code?: unknown } })?.error?.code;
    return typeof code === 'string' ? code : null;
  } catch {
    return null;
  }
};

/** CVC prices in its own tokens; the ledger is micro-USD. One rate bridges them. */
// Provider credits and the user-facing π denomination are independent.
export const tokensPerUsd = () =>
  isPanaken() ? PANAKEN_CREDITS_PER_USD : aicoEnv.AICO_CVC_TOKENS_PER_USD;

/** Never grant more capacity than was paid for: floor, like `removeMultiplierMicroUsd`. */
export const usdToCvcTokens = (usd: number): number => {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  // Multiplying a decimal USD float directly can lose an entire credit
  // (35 micro-USD * 20M/USD yields 699.999...). Preserve exact micro amounts.
  const micro = Math.round(usd * 1_000_000);
  if (isPanaken() && micro / 1_000_000 === usd) {
    return micro * (PANAKEN_CREDITS_PER_USD / 1_000_000);
  }
  return Math.floor(usd * tokensPerUsd());
};

export const cvcTokensToUsd = (tokens: number): number => {
  if (!Number.isFinite(tokens) || tokens <= 0) return 0;
  return tokens / tokensPerUsd();
};

/**
 * `/v1/balance` is Cloudflare-fronted and rate limited — three calls in immediate
 * succession measured 200, 429, 429, with no `Retry-After` or `X-RateLimit-*`
 * header to read. It recovers within seconds.
 *
 * A 429 must never be allowed to look like a zero balance: that would read as
 * "this member has spent everything" and cut them off. Retry, then throw.
 */
const RATE_LIMIT_RETRIES = 3;
const RATE_LIMIT_BACKOFF_MS = [400, 1200, 3000];

/**
 * Per-attempt cap on waiting for response headers. From the production host some
 * connections to CVC are accepted and never answered; without a cap Node waits
 * minutes, and every caller (billing sources, the chat allow-gate) hangs with it.
 */
const REQUEST_TIMEOUT_MS = 8000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Comma-separated per their Primary/Fallback domain guidance, tried in order. */
const resolveBaseUrls = (): string[] => {
  if (isPanaken()) return [PANAKEN_ORIGIN];
  const configured = aicoEnv.CHEAPVIBECODE_BASE_URL.split(',')
    .map((url) => url.trim().replace(/\/$/, ''))
    .filter(Boolean);
  return configured.length > 0 ? configured : ['https://ru.cheapvibecode.ru'];
};

const readBalanceTokens = (json: unknown, account = false): number => {
  const root = (json ?? {}) as Record<string, unknown>;
  const data = (root.data as Record<string, unknown> | undefined) ?? root;
  if (isPanaken()) {
    const meta = data.key as { is_primary?: boolean } | undefined;
    // Primary balance excludes earmarked keys. A member's available balance can
    // also be below their actual allowance if the pool is temporarily short.
    const value = account ? data.wallet_available_credits : data.remaining_credits;
    if (
      data.credits_per_usd !== PANAKEN_CREDITS_PER_USD ||
      meta?.is_primary !== account ||
      !Number.isSafeInteger(value) ||
      Number(value) < 0
    ) {
      throw new Error('Invalid Panaken balance, issuer role or credit conversion');
    }
    return Number(value);
  }
  // Their responses have used `token_balance`; accept the obvious synonyms rather
  // than reporting a zero balance because a field was renamed.
  const raw = data.token_balance ?? data.balance ?? data.tokens ?? data.tokens_remaining;
  const tokens = Number(raw);
  if (!Number.isFinite(tokens)) {
    throw new Error('CheapVibeCode balance response missing a numeric balance');
  }
  return tokens;
};

const CVC_CAPABILITIES = {
  nativePeriodicLimits: false,
  readKeyBySecret: true,
  revoke: true,
  updateLimit: false,
} as const;

/**
 * One request, tried across every configured domain, retrying 429 with backoff.
 * `apiKey` is per call because per-key state is read by authenticating *as* that
 * key — the primary credential is used only for create, edit and the account float.
 *
 * A `mutation` is never re-sent once it may have been received: a network error
 * or 5xx throws {@link CheapVibeCodeAmbiguousEditError} instead of moving on to
 * the fallback domain. A 429 is still retried, because it was not processed.
 */
const cvcRequest = async <T>(
  path: string,
  init: RequestInit & { method: string },
  apiKey: string,
  options: { mutation?: boolean; quietStatuses?: number[] } = {},
): Promise<T> => {
  assertManagedIssuer(apiKey);
  const baseUrls = resolveBaseUrls();
  if (!isPanaken() && baseUrls.some((url) => new URL(url).origin === PANAKEN_ORIGIN)) {
    throw new Error('Panaken requires explicit managed gateway activation');
  }
  let lastError: Error | null = null;

  for (const baseUrl of baseUrls) {
    for (let attempt = 0; attempt <= RATE_LIMIT_RETRIES; attempt += 1) {
      let res: Response;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        res = await fetch(`${baseUrl}${path}`, {
          ...init,
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            ...init.headers,
          },
          redirect: 'error',
          signal: controller.signal,
        });
      } catch (error) {
        // A timed-out edit may still have been received, so it is outcome-unknown too.
        if (options.mutation) throw new CheapVibeCodeAmbiguousEditError(null);
        // Network-level failure: try the fallback domain rather than retrying.
        lastError = error as Error;
        break;
      } finally {
        clearTimeout(timer);
      }

      if (res.status === 429 && attempt < RATE_LIMIT_RETRIES) {
        await sleep(RATE_LIMIT_BACKOFF_MS[attempt] ?? 3000);
        continue;
      }

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        // DATA-013: never embed an upstream body in Error.message.
        // Include the base URL: with multiple failover domains, the domain
        // that failed is what distinguishes a dead host from a bad request.
        if (!options.quietStatuses?.includes(res.status)) {
          console.warn('[cheapvibecode] API error', {
            baseUrl,
            path,
            status: res.status,
          });
        }
        const code = readErrorCode(body);
        if (
          (isPanaken() && code === 'key_limit') ||
          (res.status === 409 &&
            (code === CVC_KEY_LIMIT_CODE || (!code && body.includes(CVC_KEY_LIMIT_CODE))))
        ) {
          throw new ManagedKeyCapacityError();
        }
        if (options.mutation && (res.status >= 500 || res.status === 429)) {
          throw new CheapVibeCodeAmbiguousEditError(res.status);
        }
        lastError = new CheapVibeCodeApiError(res.status, res.statusText, code);
        // 5xx and 429-after-retries are worth the fallback domain; a 4xx is our
        // own request being wrong and will fail identically there.
        if (res.status < 500 && res.status !== 429) throw lastError;
        break;
      }

      if (res.status === 204) return undefined as T;
      try {
        return (await res.json()) as T;
      } catch {
        if (options.mutation) throw new CheapVibeCodeAmbiguousEditError(res.status);
        throw new Error('Invalid response from managed provider');
      }
    }
  }

  throw lastError ?? new Error('CheapVibeCode API unreachable');
};

/**
 * Reads the balance of one key by authenticating as it. Needs no management
 * credential, which is why the product server can call it directly instead of
 * proxying through the control plane.
 */
export const fetchKeyBalanceUsd = async (
  apiKey: string,
  options: { account?: boolean; expectUnauthorized?: boolean } = {},
): Promise<number> =>
  cvcTokensToUsd(
    readBalanceTokens(
      await cvcRequest<unknown>('/v1/balance', { method: 'GET' }, apiKey, {
        quietStatuses: options.expectUnauthorized ? [401, 403] : undefined,
      }),
      options.account,
    ),
  );

/** Shared by both clients: per-key state comes from the member's own credential. */
const getKeyByCredential: ManagedProviderClient['getKey'] = async (credential) => {
  if (!credential.apiKey) {
    throw new Error(
      'CheapVibeCode reads per-key balance by authenticating as the key — apiKey is required',
    );
  }

  const remainingUsd = await fetchKeyBalanceUsd(credential.apiKey, {
    expectUnauthorized: credential.expectUnauthorized,
  });
  const limitUsd = credential.limitUsd;

  return {
    // No upstream disable exists, so a key is never reported disabled here.
    // Retirement is enforced by us refusing to hand the key to a runtime.
    disabled: false,
    hash: credential.hash,
    limit: limitUsd ?? null,
    limitRemaining: remainingUsd,
    name: null,
    // Spend is what the mint-time limit no longer covers. Without the limit we
    // report 0 rather than guess — see `ManagedKeyCredential.limitUsd`.
    usage: limitUsd == null ? 0 : Math.max(0, limitUsd - remainingUsd),
    usageDaily: null,
    usageMonthly: null,
    usageWeekly: null,
  } satisfies ManagedKeyInfo;
};

/** Body of `POST /v1/keys/edit` for the operations Aico performs. */
export type CheapVibeCodeKeyEdit =
  | { active: boolean; key: string }
  | { delete: true; key: string }
  | { additional_tokens: number; key: string }
  | { key: string; token_limit: number };

/** The parts of an edit's `meta` Aico reads. `null` when the answer had none (delete). */
export type CheapVibeCodeKeyMeta = {
  active: boolean;
  tokenLimit: number | null;
  tokensUsed: number;
};

export const parseKeyEditMeta = (json: unknown): CheapVibeCodeKeyMeta | null => {
  const meta = (json as { meta?: Record<string, unknown> } | null)?.meta;
  if (!meta || typeof meta !== 'object') return null;
  if (
    isPanaken() &&
    (!Number.isSafeInteger(meta.token_limit) ||
      Number(meta.token_limit) <= 0 ||
      !Number.isSafeInteger(meta.tokens_used) ||
      Number(meta.tokens_used) < 0 ||
      typeof meta.is_active !== 'boolean' ||
      meta.is_primary === true)
  ) {
    throw new CheapVibeCodeAmbiguousEditError(null);
  }
  const limit = meta.token_limit == null ? null : Number(meta.token_limit);
  return {
    active: meta.is_active !== false,
    tokenLimit: limit != null && Number.isFinite(limit) ? limit : null,
    tokensUsed: Math.max(0, Number(meta.tokens_used ?? 0) || 0),
  };
};

const keyInfoFromMeta = (hash: string, meta: CheapVibeCodeKeyMeta): ManagedKeyInfo => ({
  disabled: !meta.active,
  hash,
  limit: meta.tokenLimit == null ? null : cvcTokensToUsd(meta.tokenLimit),
  limitRemaining:
    meta.tokenLimit == null ? null : cvcTokensToUsd(Math.max(0, meta.tokenLimit - meta.tokensUsed)),
  name: null,
  usage: cvcTokensToUsd(meta.tokensUsed),
  usageDaily: null,
  usageMonthly: null,
  usageWeekly: null,
});

const requireSecret = (credential: { apiKey?: string }, op: string): string => {
  if (!credential.apiKey) {
    throw new Error(`CheapVibeCode ${op} names the key by its secret — apiKey is required`);
  }
  assertManagedIssuer(credential.apiKey);
  return credential.apiKey;
};

/**
 * `updateKey` / `resizeKey` / `deleteKey` for both clients, over whichever
 * transport reaches `POST /v1/keys/edit`. `updateKey` is freeze/unfreeze only;
 * limits move through `resizeKey`.
 */
const keyEditOps = (
  edit: (body: CheapVibeCodeKeyEdit) => Promise<CheapVibeCodeKeyMeta | null>,
) => ({
  deleteKey: (async (credential) => {
    const key = requireSecret(credential, 'deleteKey');
    try {
      await edit({ delete: true, key });
    } catch (error) {
      // Already gone (or never ours): the outcome the caller wanted.
      if ((error as { status?: unknown })?.status === 404) return;
      throw error;
    }
  }) satisfies NonNullable<ManagedProviderClient['deleteKey']>,

  updateKey: (async (params) => {
    if (params.disabled === undefined || params.limitUsd !== undefined) {
      throw new Error('CheapVibeCode keys support freeze/unfreeze only; limits are fixed at mint');
    }
    const meta = await edit({ active: !params.disabled, key: requireSecret(params, 'updateKey') });
    if (meta) return keyInfoFromMeta(params.hash, meta);
    return {
      disabled: params.disabled,
      hash: params.hash,
      limit: null,
      limitRemaining: null,
      name: null,
      usage: 0,
      usageDaily: null,
      usageMonthly: null,
      usageWeekly: null,
    } satisfies ManagedKeyInfo;
  }) satisfies NonNullable<ManagedProviderClient['updateKey']>,

  /**
   * Freeze state first — idempotent, and its answer is the live limit — then at
   * most one limit edit sized from that live figure. A raise that times out is
   * never retried here; the next call reads the limit again and adds only what
   * is still missing, so a raise that did land is not applied twice.
   *
   * A reduction is clamped to what the key has already used (and to CVC's
   * minimum of 1), because CVC refuses a limit below `tokens_used`.
   */
  resizeKey: (async (params) => {
    const key = requireSecret(params, 'resizeKey');
    const live = await edit({ active: params.active, key });
    if (!live || live.tokenLimit == null) {
      throw new Error('CheapVibeCode key has no readable token_limit; refusing to resize');
    }
    const target = usdToCvcTokens(params.limitUsd);
    let meta: CheapVibeCodeKeyMeta | null = live;
    if (target > live.tokenLimit) {
      meta = await edit({ additional_tokens: target - live.tokenLimit, key });
    } else {
      const floor = Math.max(target, live.tokensUsed, 1);
      if (floor < live.tokenLimit) meta = await edit({ key, token_limit: floor });
    }
    if (
      isPanaken() &&
      (!meta ||
        meta.active !== params.active ||
        meta.tokenLimit !== Math.max(target, live.tokensUsed, 1))
    ) {
      throw new CheapVibeCodeAmbiguousEditError(null);
    }
    if (!meta) throw new Error('CheapVibeCode key edit returned no meta');
    return keyInfoFromMeta(params.hash, meta);
  }) satisfies NonNullable<ManagedProviderClient['resizeKey']>,
});

/** Maps a `POST /v1/keys` response onto the neutral shape. */
const parseCreateKeyResponse = (
  json: { key?: string; meta?: Record<string, unknown> },
  requestedName: string,
): CreateManagedKeyResult => {
  const meta = json.meta ?? {};
  const key = String(json.key ?? '');
  // A key with no secret is unusable AND unrevokable — fail before persisting
  // anything that would point at it.
  if (!key) throw new Error('CheapVibeCode createKey response missing key');
  assertManagedIssuer(key);

  const mintedLimit = meta.token_limit == null ? null : Number(meta.token_limit);
  const usedTokens = Number(meta.tokens_used ?? 0);

  return {
    disabled: meta.is_active === false,
    hash: String(meta.id ?? ''),
    key,
    limit: mintedLimit == null ? null : cvcTokensToUsd(mintedLimit),
    limitRemaining:
      mintedLimit == null ? null : cvcTokensToUsd(Math.max(0, mintedLimit - usedTokens)),
    name: meta.name == null ? requestedName : String(meta.name),
    usage: cvcTokensToUsd(usedTokens),
    // No native period reset, so there is no per-period figure to report. Null is
    // the signal for the caller to use its own checkpoint arithmetic.
    usageDaily: null,
    usageMonthly: null,
    usageWeekly: null,
  };
};

/**
 * `/v1/models` is the one management-surface route that needs no key-specific
 * state, but it still needs *a* key, and the only one the control plane holds is
 * the primary. Mapping happens through `mapCheapVibeCodeModelCard` — the same
 * function the chat runtime's model fetcher uses — so the synced catalog and a
 * live fetch can never disagree about how a coefficient becomes a price.
 *
 * Note the list is the provider's whole inventory: CVC does not filter
 * `/v1/models` by a key's `allowed_models`.
 */
const fetchCatalog = async (apiKey: string): Promise<ChatModelCard[]> => {
  const json = await cvcRequest<{ data?: unknown[]; models?: unknown[] }>(
    '/v1/models',
    { method: 'GET' },
    apiKey,
  );
  const list = json?.data ?? json?.models;
  if (!Array.isArray(list)) throw new Error('CheapVibeCode model list response has no model array');
  return list
    .filter((model): model is { id: string } => typeof (model as { id?: unknown })?.id === 'string')
    .map((model) => mapCheapVibeCodeModelCard(model as never)) as ChatModelCard[];
};

/**
 * Control-plane client: holds the primary key, which is BOTH the management and
 * a fully funded inference credential. Must never be constructed on the product
 * server — see `createManagedProviderClient`.
 */
export class HttpCheapVibeCodeClient implements ManagedProviderClient {
  readonly capabilities = CVC_CAPABILITIES;

  readonly providerId = 'cheapvibecode' as const;

  constructor(private readonly primaryApiKey: string) {}

  createKey: ManagedProviderClient['createKey'] = async (params) =>
    this.createKeyWithTokenLimit({
      allowedModels: params.allowedModels,
      name: params.name,
      tokenLimit: usdToCvcTokens(params.limitUsd),
    });

  /**
   * Mint a key from an exact CVC token limit rather than a USD figure.
   *
   * The control-plane proxy uses this so the token count the product server
   * computed reaches CVC unchanged. Going back through USD would floor twice
   * and, worse, would make the minted limit depend on both processes agreeing on
   * `AICO_CVC_TOKENS_PER_USD` — a silent re-denomination if they ever drift.
   */
  createKeyWithTokenLimit = async (params: {
    allowedModels?: string[];
    name: string;
    tokenLimit: number;
  }): Promise<CreateManagedKeyResult> => {
    if (!Number.isSafeInteger(params.tokenLimit) || params.tokenLimit <= 0) {
      throw new Error('A finite positive key limit is required');
    }
    const json = await cvcRequest<{ key?: string; meta?: Record<string, unknown> }>(
      '/v1/keys',
      {
        body: JSON.stringify({
          name: params.name,
          token_limit: params.tokenLimit,
          ...(params.allowedModels?.length ? { allowed_models: params.allowedModels } : {}),
        }),
        method: 'POST',
      },
      this.primaryApiKey,
      { mutation: true },
    );
    if (isPanaken()) {
      if (!json) throw new CheapVibeCodeAmbiguousEditError(null);
      const { key, meta } = json;
      const delegated = typeof key === 'string' && isPanakenKey(key) && key !== this.primaryApiKey;
      if (
        !delegated ||
        !meta ||
        typeof meta.id !== 'string' ||
        !meta.id.trim() ||
        meta.is_active !== true ||
        meta.is_primary !== false ||
        meta.token_limit !== params.tokenLimit ||
        meta.tokens_used !== 0
      ) {
        // Never hand a malformed or unlimited key to a caller. No automatic remint.
        if (delegated && meta?.is_primary === false) {
          await this.editKey({ active: false, key }).catch(() => null);
        }
        throw new CheapVibeCodeAmbiguousEditError(null);
      }
    }
    return parseCreateKeyResponse(json, params.name);
  };

  /**
   * Raw `POST /v1/keys/edit` with the primary key. Refuses the primary itself:
   * freezing or deleting it makes CVC promote another key to primary.
   */
  editKey = async (body: CheapVibeCodeKeyEdit): Promise<CheapVibeCodeKeyMeta | null> => {
    assertManagedIssuer(body.key);
    if (body.key === this.primaryApiKey) {
      throw new Error('Refusing to edit the CheapVibeCode primary key');
    }
    const json = await cvcRequest(
      '/v1/keys/edit',
      { body: JSON.stringify(body), method: 'POST' },
      this.primaryApiKey,
      { mutation: true },
    );
    const meta = parseKeyEditMeta(json);
    if (
      isPanaken() &&
      !('delete' in body) &&
      (!meta ||
        ('active' in body && meta.active !== body.active) ||
        ('token_limit' in body && meta.tokenLimit !== body.token_limit))
    ) {
      throw new CheapVibeCodeAmbiguousEditError(null);
    }
    return meta;
  };

  private readonly ops = keyEditOps(this.editKey);

  deleteKey = this.ops.deleteKey;

  resizeKey = this.ops.resizeKey;

  updateKey = this.ops.updateKey;

  getKey = getKeyByCredential;

  listModels: NonNullable<ManagedProviderClient['listModels']> = async () =>
    fetchCatalog(this.primaryApiKey);

  getAccountBalanceUsd: ManagedProviderClient['getAccountBalanceUsd'] = async () =>
    fetchKeyBalanceUsd(this.primaryApiKey, { account: true });
}

/**
 * Product-server client. Mints keys and reads the account float through the Aico
 * control plane so `CHEAPVIBECODE_MANAGEMENT_API_KEY` never lives on the customer
 * app process — the same containment `OPENROUTER_MANAGEMENT_API_KEY` has, and it
 * matters more here because the CVC primary key can spend the float directly.
 *
 * `getKey` deliberately does NOT go through the proxy: a key's balance is read by
 * authenticating as that key, which the product server already holds in order to
 * make inference calls at all. Proxying it would add a hop and widen the control
 * plane's surface for no security gain.
 */
export class RemoteCheapVibeCodeClient implements ManagedProviderClient {
  readonly capabilities = CVC_CAPABILITIES;

  readonly providerId = 'cheapvibecode' as const;

  constructor(
    private readonly baseUrl: string,
    private readonly serviceToken: string,
  ) {}

  private async request<T>(path: string, init: RequestInit & { method: string }): Promise<T> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/internal/cheapvibecode${path}`, {
      ...init,
      redirect: 'error',
      headers: {
        'Authorization': `Bearer ${this.serviceToken}`,
        'Content-Type': 'application/json',
        ...init.headers,
      },
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      // DATA-013: never embed an upstream body in Error.message.
      console.warn('[cheapvibecode] control-plane proxy error', {
        path,
        status: res.status,
      });
      if (res.status === 409 && body.includes(MANAGED_KEY_CAPACITY)) {
        throw new ManagedKeyCapacityError();
      }
      if (body.includes(EDIT_OUTCOME_UNKNOWN)) throw new CheapVibeCodeAmbiguousEditError(null);
      throw Object.assign(
        new Error(`Control plane CheapVibeCode proxy ${res.status}: ${res.statusText}`),
        // `gatewayCode` is the proxy's `error` field: CheapVibeCode's own code
        // (or `cheapvibecode_rejected`) when CVC refused, `unauthorized` when the
        // control plane refused us. Callers that act on a CVC refusal need to
        // tell the two apart; the status alone cannot.
        { gatewayCode: parseProxyErrorCode(body), status: res.status },
      );
    }

    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  createKey: ManagedProviderClient['createKey'] = async (params) => {
    const json = await this.request<{ key?: string; meta?: Record<string, unknown> }>('/v1/keys', {
      body: JSON.stringify({
        allowed_models: params.allowedModels,
        name: params.name,
        token_limit: usdToCvcTokens(params.limitUsd),
      }),
      method: 'POST',
    });
    return parseCreateKeyResponse(json, params.name);
  };

  private readonly ops = keyEditOps(async (body) =>
    parseKeyEditMeta(
      await this.request('/v1/keys/edit', { body: JSON.stringify(body), method: 'POST' }),
    ),
  );

  deleteKey = this.ops.deleteKey;

  resizeKey = this.ops.resizeKey;

  updateKey = this.ops.updateKey;

  getKey = getKeyByCredential;

  /**
   * Proxied rather than fetched directly: `/v1/models` needs a CVC credential and
   * the product server holds only per-member keys, which are minted with an
   * `allowed_models` scope and so must not be the source of a platform catalog.
   */
  listModels: NonNullable<ManagedProviderClient['listModels']> = async () =>
    this.request<ChatModelCard[]>('/v1/models', { method: 'GET' });

  getAccountBalanceUsd: ManagedProviderClient['getAccountBalanceUsd'] = async () => {
    const json = await this.request<{ balanceUsd?: number }>('/v1/balance', { method: 'GET' });
    const usd = Number(json.balanceUsd);
    if (!Number.isFinite(usd)) throw new Error('Control plane returned no CheapVibeCode balance');
    return usd;
  };
}

/**
 * In-memory mock for local QA. Models CVC faithfully — edit addresses a key by
 * its secret, a frozen or deleted key cannot read its balance, `token_limit`
 * only goes down and `additional_tokens` only up, and balance falls only when
 * `__spend` is called — so a code path that
 * would break against the real API breaks here too.
 */
export class MockCheapVibeCodeClient implements ManagedProviderClient {
  readonly capabilities = CVC_CAPABILITIES;

  readonly providerId = 'cheapvibecode' as const;

  private keys = new Map<string, { active: boolean; limitTokens: number; usedTokens: number }>();

  private accountTokens = 25_000_000;

  createKey: ManagedProviderClient['createKey'] = async (params) => {
    const id = crypto.randomUUID();
    const limitTokens = usdToCvcTokens(params.limitUsd);
    const key = `sk-cvc-mock-${id.replaceAll('-', '').slice(0, 20)}`;
    this.keys.set(key, { active: true, limitTokens, usedTokens: 0 });
    return {
      disabled: false,
      hash: id,
      key,
      limit: cvcTokensToUsd(limitTokens),
      limitRemaining: cvcTokensToUsd(limitTokens),
      name: params.name,
      usage: 0,
      usageDaily: null,
      usageMonthly: null,
      usageWeekly: null,
    };
  };

  getKey: ManagedProviderClient['getKey'] = async (credential) => {
    if (!credential.apiKey) throw new Error('CheapVibeCode mock requires apiKey');
    const row = this.keys.get(credential.apiKey);
    if (!row) throw new Error(`CheapVibeCode mock key not found: ${credential.hash}`);
    if (!row.active) throw new CheapVibeCodeApiError(401, 'Unauthorized', null);
    const remainingUsd = cvcTokensToUsd(Math.max(0, row.limitTokens - row.usedTokens));
    const limitUsd = credential.limitUsd ?? cvcTokensToUsd(row.limitTokens);
    return {
      disabled: false,
      hash: credential.hash,
      limit: limitUsd,
      limitRemaining: remainingUsd,
      name: null,
      usage: Math.max(0, limitUsd - remainingUsd),
      usageDaily: null,
      usageMonthly: null,
      usageWeekly: null,
    };
  };

  getAccountBalanceUsd: ManagedProviderClient['getAccountBalanceUsd'] = async () =>
    cvcTokensToUsd(this.accountTokens);

  /** Test seam: every edit body received, secrets included (tests only). */
  __edits: CheapVibeCodeKeyEdit[] = [];

  private readonly ops = keyEditOps(async (body) => {
    this.__edits.push(body);
    const row = this.keys.get(body.key);
    if (!row) throw new CheapVibeCodeApiError(404, 'Not Found', null);
    if ('delete' in body) {
      this.keys.delete(body.key);
      return null;
    }
    if ('active' in body) row.active = body.active;
    else if ('additional_tokens' in body) row.limitTokens += body.additional_tokens;
    else {
      if (body.token_limit > row.limitTokens || body.token_limit < Math.max(1, row.usedTokens)) {
        throw new CheapVibeCodeApiError(400, 'Bad Request', 'token_limit_not_reduced');
      }
      row.limitTokens = body.token_limit;
    }
    return { active: row.active, tokenLimit: row.limitTokens, tokensUsed: row.usedTokens };
  });

  deleteKey = this.ops.deleteKey;

  resizeKey = this.ops.resizeKey;

  updateKey = this.ops.updateKey;

  /** Test seam: a key's live token limit, or null once deleted. */
  __limitTokens = (apiKey: string) => this.keys.get(apiKey)?.limitTokens ?? null;

  /** Test seam: whether a key still exists upstream, and whether it is frozen. */
  __state = (apiKey: string) => {
    const row = this.keys.get(apiKey);
    return row ? (row.active ? 'active' : 'frozen') : 'deleted';
  };

  /** Test seam: simulate upstream spend against a key. */
  __spend = (apiKey: string, tokens: number) => {
    const row = this.keys.get(apiKey);
    if (!row) throw new Error(`CheapVibeCode mock key not found: ${apiKey}`);
    row.usedTokens += tokens;
    this.accountTokens = Math.max(0, this.accountTokens - tokens);
  };
}
