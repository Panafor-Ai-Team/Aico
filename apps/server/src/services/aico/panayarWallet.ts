import { INBOX_SESSION_ID } from '@lobechat/const';
import { and, eq } from 'drizzle-orm';

import { AicoBillingModel } from '@/database/models/aicoBilling';
import { AicoUsageLedgerModel } from '@/database/models/aicoUsageLedger';
import { OrganizationModel } from '@/database/models/organization';
import { agents, topics } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';
import { cycleRemainingMicroUsd } from '@/database/utils/aicoMoney';
import { aicoEnv } from '@/envs/aico';

export type PanayarWalletMode = 'always' | 'fallback' | 'off';

export interface PanayarWalletConfig {
  allowedModels: ReadonlySet<string>;
  limitMicroUsd: number;
  maxOutputTokens: number;
  maxRequests: number | null;
  mode: PanayarWalletMode;
}

const parseNonNegInt = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

/**
 * Reads Panayar hidden-wallet configuration dynamically from `process.env` with
 * typed `aicoEnv` defaults. Server-only — never expose to clients.
 */
export const getPanayarWalletConfig = (): PanayarWalletConfig => {
  const rawMode = (process.env.AICO_PANAYAR_WALLET_MODE ?? aicoEnv.AICO_PANAYAR_WALLET_MODE ?? 'fallback')
    .trim()
    .toLowerCase();
  const mode: PanayarWalletMode =
    rawMode === 'off' || rawMode === 'always' || rawMode === 'fallback' ? rawMode : 'fallback';

  const limitMicroUsd = parseNonNegInt(
    process.env.AICO_PANAYAR_WALLET_LIMIT_MICRO_USD,
    aicoEnv.AICO_PANAYAR_WALLET_LIMIT_MICRO_USD,
  );

  const rawMaxRequests = parseNonNegInt(
    process.env.AICO_PANAYAR_WALLET_MAX_REQUESTS,
    aicoEnv.AICO_PANAYAR_WALLET_MAX_REQUESTS,
  );
  const maxRequests = rawMaxRequests > 0 ? rawMaxRequests : null;

  const rawMaxOut = parseNonNegInt(
    process.env.AICO_PANAYAR_WALLET_MAX_OUTPUT_TOKENS,
    aicoEnv.AICO_PANAYAR_WALLET_MAX_OUTPUT_TOKENS,
  );
  const maxOutputTokens = Math.min(32_000, Math.max(256, rawMaxOut || 2048));

  const rawAllowed =
    process.env.AICO_PANAYAR_WALLET_ALLOWED_MODELS ?? aicoEnv.AICO_PANAYAR_WALLET_ALLOWED_MODELS ?? '';
  const allowedModels = new Set(
    rawAllowed
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  );

  return {
    allowedModels,
    limitMicroUsd,
    maxOutputTokens,
    maxRequests,
    mode,
  };
};

export const isPanayarModelAllowed = (
  modelId: string,
  config: PanayarWalletConfig = getPanayarWalletConfig(),
): boolean => {
  if (config.allowedModels.size === 0) return true;
  return config.allowedModels.has(modelId);
};

/**
 * Resolves the platform upstream inference key used for hidden Panayar wallet
 * traffic. Never mints per-user upstream keys and never falls back to BYOK.
 */
export const resolvePanayarInferenceApiKey = (sharedKey?: string | null): string | null => {
  const dedicated = (
    process.env.AICO_PANAYAR_INFERENCE_API_KEY ?? aicoEnv.AICO_PANAYAR_INFERENCE_API_KEY
  )?.trim();
  if (dedicated) return dedicated;

  const shared = (
    sharedKey ??
    process.env.AICO_SHARED_INFERENCE_API_KEY ??
    aicoEnv.AICO_SHARED_INFERENCE_API_KEY
  )?.trim();
  return shared || null;
};

/**
 * Server-verified check: does `(agentId, userId)` belong to the user's real
 * builtin Panayar (`slug = 'inbox'`) agent in PostgreSQL?
 */
export const isPanayarInboxAgent = async (
  db: LobeChatDatabase,
  userId: string,
  agentId?: string | null,
): Promise<boolean> => {
  if (!agentId?.trim() || typeof db?.select !== 'function') return false;
  const [row] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(
      and(eq(agents.id, agentId.trim()), eq(agents.userId, userId), eq(agents.slug, INBOX_SESSION_ID)),
    )
    .limit(1);
  return Boolean(row);
};

/**
 * Unforgeable server-side eligibility check for `/webapi/chat/[provider]`.
 *
 * - If `topicId` is supplied, verifies in PostgreSQL that the topic belongs to
 *   `userId` AND its owning agent has `slug = 'inbox'` and `userId = userId`
 *   (so a forged `agentId` header cannot attach a non-Panayar topic to Panayar).
 * - Only when `topicId` is absent (first message before topic persistence) does
 *   it verify `(agentId, userId)` directly against `agents.slug = 'inbox'`.
 */
export const isPanayarChatRequestEligible = async (
  db: LobeChatDatabase,
  userId: string,
  params: { agentId?: string | null; topicId?: string | null },
): Promise<boolean> => {
  if (typeof db?.select !== 'function') return false;
  const topicId = params.topicId?.trim();
  if (topicId) {
    const [row] = await db
      .select({ agentId: agents.id })
      .from(topics)
      .innerJoin(agents, eq(agents.id, topics.agentId))
      .where(
        and(
          eq(topics.id, topicId),
          eq(topics.userId, userId),
          eq(agents.userId, userId),
          eq(agents.slug, INBOX_SESSION_ID),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  return isPanayarInboxAgent(db, userId, params.agentId);
};

/**
 * Returns true if the user currently has any spendable credit on their personal
 * wallet OR on any active organization member budget. Used in `fallback` mode
 * so users who already have credits spend their own wallet first.
 */
export const hasAnySpendableUserCredit = async (
  db: LobeChatDatabase,
  userId: string,
  authoritative: boolean,
): Promise<boolean> => {
  const billingModel = new AicoBillingModel(db);
  const wallet = await billingModel.getUserWallet(userId);
  if (wallet?.isActive) {
    const personalRemaining = authoritative
      ? Number(wallet.rawCapacityMicroUsd ?? 0) -
        Number(wallet.rawUsedMicroUsd ?? 0) -
        Number(wallet.rawHeldMicroUsd ?? 0)
      : Number(wallet.balanceMicroUsd ?? 0) - Math.max(0, Number(wallet.settledUsageMicroUsd ?? 0));
    if (personalRemaining > 0) return true;
  }

  const orgModel = new OrganizationModel(db);
  const orgs = await orgModel.listForUser(userId);
  for (const org of orgs) {
    if (org.status !== 'active') continue;
    const me = await orgModel.getMemberByUser({ orgId: org.id, userId });
    if (!me) continue;
    const budget = await orgModel.getMemberBudget(me.id);
    if (!budget?.isActive) continue;
    if (budget.renewalStatus === 'renewal_pending' || budget.renewalStatus === 'renewal_failed') {
      continue;
    }
    const held = authoritative ? Math.max(0, Number(budget.heldMicroUsd ?? 0)) : 0;
    if (cycleRemainingMicroUsd(budget) - held > 0) return true;
  }

  return false;
};

/**
 * Opaque boolean check for `aicoBilling.getMyBillingSources`.
 * Never returns any balance, cap, request count, or wallet record to the client.
 */
export const isPanayarSubsidyAvailableForUser = async (
  db: LobeChatDatabase,
  userId: string,
  params: {
    hasUserSpendableCredit: boolean;
    personalWalletActive: boolean;
    sharedKey?: string | null;
  },
): Promise<boolean> => {
  const cfg = getPanayarWalletConfig();
  if (cfg.mode === 'off' || cfg.limitMicroUsd <= 0) return false;
  if (!resolvePanayarInferenceApiKey(params.sharedKey)) return false;

  // An operator-deactivated personal account never receives hidden Panayar subsidy.
  if (!params.personalWalletActive) return false;

  if (cfg.mode === 'fallback' && params.hasUserSpendableCredit) {
    return false;
  }

  const ledger = new AicoUsageLedgerModel(db);
  const existing = await ledger.getPanayarWallet(userId);
  if (!existing) {
    // Will be lazily provisioned on first eligible Panayar call with cfg.limitMicroUsd > 0.
    return true;
  }

  if (!existing.isActive) return false;
  if (existing.maxRequests !== null && Number(existing.requestCount ?? 0) >= existing.maxRequests) {
    return false;
  }
  const remaining =
    Number(existing.rawCapacityMicroUsd ?? 0) -
    Number(existing.rawUsedMicroUsd ?? 0) -
    Number(existing.rawHeldMicroUsd ?? 0);
  return remaining > 0;
};
