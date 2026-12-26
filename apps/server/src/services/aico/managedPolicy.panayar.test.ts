// @vitest-environment node
import { MANAGED_PROVIDER_ID } from '@lobechat/business-const';
import { INBOX_SESSION_ID } from '@lobechat/const';
import type { LobeChatDatabase } from '@lobechat/database';
import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AicoUsageLedgerModel } from '@/database/models/aicoUsageLedger';
import { agents, topics, users } from '@/database/schemas';
import {
  openrouterModelCatalog,
  panayarWallets,
  userWallets,
} from '@/database/schemas/aicoOrganization';

import { parseAicoBillingContext } from './billingContext';
import { AicoManagedPolicy } from './managedPolicy';
import {
  isPanayarChatRequestEligible,
  isPanayarSubsidyAvailableForUser,
} from './panayarWallet';

describe('Hidden Panayar-only 3rd wallet · policy & security boundaries', () => {
  let db: LobeChatDatabase;
  let ledger: AicoUsageLedgerModel;
  const userId = 'panayar-policy-user';
  const otherUserId = 'panayar-other-user';

  const savedEnv = {
    AICO_PANAYAR_INFERENCE_API_KEY: process.env.AICO_PANAYAR_INFERENCE_API_KEY,
    AICO_PANAYAR_WALLET_ALLOWED_MODELS: process.env.AICO_PANAYAR_WALLET_ALLOWED_MODELS,
    AICO_PANAYAR_WALLET_LIMIT_MICRO_USD: process.env.AICO_PANAYAR_WALLET_LIMIT_MICRO_USD,
    AICO_PANAYAR_WALLET_MAX_REQUESTS: process.env.AICO_PANAYAR_WALLET_MAX_REQUESTS,
    AICO_PANAYAR_WALLET_MODE: process.env.AICO_PANAYAR_WALLET_MODE,
    AICO_SHARED_INFERENCE_API_KEY: process.env.AICO_SHARED_INFERENCE_API_KEY,
  };

  const cleanup = async () => {
    await db.delete(panayarWallets);
    await db.delete(userWallets);
    await db.delete(topics);
    await db.delete(agents);
    await db.delete(openrouterModelCatalog);
    await db.delete(users);
  };

  beforeEach(async () => {
    db = await getTestDB();
    ledger = new AicoUsageLedgerModel(db);
    await cleanup();

    process.env.AICO_PANAYAR_WALLET_MODE = 'fallback';
    process.env.AICO_PANAYAR_WALLET_LIMIT_MICRO_USD = '100000';
    process.env.AICO_PANAYAR_WALLET_MAX_REQUESTS = '20';
    process.env.AICO_PANAYAR_WALLET_ALLOWED_MODELS = '';
    process.env.AICO_PANAYAR_INFERENCE_API_KEY = 'sk-panayar-test-key';
    delete process.env.AICO_SHARED_INFERENCE_API_KEY;

    await db.insert(users).values([
      { email: 'panayar-user@example.com', id: userId },
      { email: 'other-user@example.com', id: otherUserId },
    ]);
  });

  afterEach(async () => {
    await cleanup();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('NEVER accepts billing.source = "panayar" from a client payload or header', () => {
    expect(() => parseAicoBillingContext({ source: 'panayar' })).toThrow(/BILLING_CONTEXT_INVALID/);
  });

  it('verifies Panayar eligibility strictly from PostgreSQL and rejects forged agent headers', async () => {
    await db.insert(agents).values([
      { id: 'agt-inbox-u1', slug: INBOX_SESSION_ID, userId },
      { id: 'agt-custom-u1', slug: 'custom-coder', userId },
      { id: 'agt-inbox-u2', slug: INBOX_SESSION_ID, userId: otherUserId },
    ]);
    await db.insert(topics).values([
      { agentId: 'agt-inbox-u1', id: 'tpc-inbox-u1', title: 'Panayar', userId },
      { agentId: 'agt-custom-u1', id: 'tpc-custom-u1', title: 'Coder', userId },
    ]);

    // Real inbox topic -> eligible
    await expect(
      isPanayarChatRequestEligible(db, userId, {
        agentId: 'agt-inbox-u1',
        topicId: 'tpc-inbox-u1',
      }),
    ).resolves.toBe(true);

    // Forged inbox agentId paired with a non-inbox topic -> REJECTED
    await expect(
      isPanayarChatRequestEligible(db, userId, {
        agentId: 'agt-inbox-u1',
        topicId: 'tpc-custom-u1',
      }),
    ).resolves.toBe(false);

    // Non-inbox agent -> REJECTED
    await expect(
      isPanayarChatRequestEligible(db, userId, { agentId: 'agt-custom-u1' }),
    ).resolves.toBe(false);

    // Another user's inbox agent -> REJECTED
    await expect(
      isPanayarChatRequestEligible(db, userId, { agentId: 'agt-inbox-u2' }),
    ).resolves.toBe(false);
  });

  it('refuses non-Panayar agents on 0 credits even when panayar wallet is enabled', async () => {
    await db.insert(userWallets).values({ balanceMicroUsd: 0, isActive: true, userId });
    const policy = new AicoManagedPolicy(db, async () => null);

    await expect(
      policy.authorize({
        billing: { source: 'personal' },
        modelId: 'glm-5.3-flash',
        panayarEligible: false,
        userId,
      }),
    ).rejects.toMatchObject({ code: 'PERSONAL_FUNDS_UNAVAILABLE' });

    expect(await ledger.getPanayarWallet(userId)).toBeUndefined();
  });

  it('fallback mode: lazily provisions hidden panayar wallet for 0-credit user on Panayar and denies once exhausted', async () => {
    await db.insert(userWallets).values({ balanceMicroUsd: 0, isActive: true, userId });
    const policy = new AicoManagedPolicy(db, async () => null);

    const ctx = await policy.authorize({
      billing: { source: 'personal' },
      modelId: 'glm-5.3-flash',
      panayarEligible: true,
      userId,
    });
    expect(ctx.billing).toEqual({ source: 'panayar' });
    expect(ctx.apiKey).toBe('sk-panayar-test-key');

    const pw = await ledger.getPanayarWallet(userId);
    expect(pw?.rawCapacityMicroUsd).toBe(100_000);
    expect(pw?.maxRequests).toBe(20);

    // Exhaust the hidden wallet -> returns standard PERSONAL_FUNDS_UNAVAILABLE (invisible!)
    await db
      .update(panayarWallets)
      .set({ rawUsedMicroUsd: 100_000 })
      .where(eq(panayarWallets.userId, userId));

    await expect(
      policy.authorize({
        billing: { source: 'personal' },
        modelId: 'glm-5.3-flash',
        panayarEligible: true,
        userId,
      }),
    ).rejects.toMatchObject({ code: 'PERSONAL_FUNDS_UNAVAILABLE' });
  });

  it('fallback mode: uses funded personal wallet instead of panayar wallet, and refuses admin-deactivated accounts', async () => {
    await db.insert(userWallets).values({
      balanceMicroUsd: 1_000_000,
      isActive: true,
      managedKeyProviderId: MANAGED_PROVIDER_ID,
      openrouterKeyCiphertext: 'enc',
      openrouterKeyId: 'cvc_key_1',
      rawCapacityMicroUsd: 800_000,
      userId,
    });
    const policy = new AicoManagedPolicy(db, async () => 'sk-user-personal-key');

    const ctx = await policy.authorize({
      billing: { source: 'personal' },
      modelId: 'glm-5.3-flash',
      panayarEligible: true,
      userId,
    });
    expect(ctx.billing).toEqual({ source: 'personal' });
    expect(ctx.apiKey).toBe('sk-user-personal-key');
    expect(await ledger.getPanayarWallet(userId)).toBeUndefined();

    // Admin deactivated account -> must NEVER receive Panayar fallback
    await db
      .update(userWallets)
      .set({ balanceMicroUsd: 0, isActive: false, rawCapacityMicroUsd: 0 })
      .where(eq(userWallets.userId, userId));

    await expect(
      policy.authorize({
        billing: { source: 'personal' },
        modelId: 'glm-5.3-flash',
        panayarEligible: true,
        userId,
      }),
    ).rejects.toMatchObject({ code: 'PERSONAL_WALLET_INACTIVE' });
  });

  it('enforces AICO_PANAYAR_WALLET_ALLOWED_MODELS on Panayar fallback calls', async () => {
    process.env.AICO_PANAYAR_WALLET_ALLOWED_MODELS = 'glm-5.3-flash,gpt-4.1-mini';
    await db.insert(userWallets).values({ balanceMicroUsd: 0, isActive: true, userId });
    const policy = new AicoManagedPolicy(db, async () => null);

    // Flagship model outside allow-list is refused
    await expect(
      policy.authorize({
        billing: { source: 'personal' },
        modelId: 'claude-opus-4-6',
        panayarEligible: true,
        userId,
      }),
    ).rejects.toMatchObject({ code: 'PERSONAL_FUNDS_UNAVAILABLE' });

    // Allowed low-cost model succeeds
    const ok = await policy.authorize({
      billing: { source: 'personal' },
      modelId: 'glm-5.3-flash',
      panayarEligible: true,
      userId,
    });
    expect(ok.billing).toEqual({ source: 'panayar' });
  });

  it('always mode: covers Panayar from hidden wallet first for funded users, then falls through to personal wallet when exhausted', async () => {
    process.env.AICO_PANAYAR_WALLET_MODE = 'always';
    await db.insert(userWallets).values({
      balanceMicroUsd: 1_000_000,
      isActive: true,
      managedKeyProviderId: MANAGED_PROVIDER_ID,
      openrouterKeyCiphertext: 'enc',
      openrouterKeyId: 'cvc_key_1',
      rawCapacityMicroUsd: 800_000,
      userId,
    });
    const policy = new AicoManagedPolicy(db, async () => 'sk-user-personal-key');

    const first = await policy.authorize({
      billing: { source: 'personal' },
      modelId: 'glm-5.3-flash',
      panayarEligible: true,
      userId,
    });
    expect(first.billing).toEqual({ source: 'panayar' });

    // Once Panayar cap is spent, funded user continues seamlessly on personal wallet
    await db
      .update(panayarWallets)
      .set({ rawUsedMicroUsd: 100_000 })
      .where(eq(panayarWallets.userId, userId));

    const second = await policy.authorize({
      billing: { source: 'personal' },
      modelId: 'glm-5.3-flash',
      panayarEligible: true,
      userId,
    });
    expect(second.billing).toEqual({ source: 'personal' });
    expect(second.apiKey).toBe('sk-user-personal-key');
  });

  it('isPanayarSubsidyAvailableForUser returns strictly boolean and respects mode, cap, and active flag', async () => {
    await expect(
      isPanayarSubsidyAvailableForUser(db, userId, {
        hasUserSpendableCredit: false,
        personalWalletActive: true,
      }),
    ).resolves.toBe(true);

    // Fallback mode returns false when user already has credits
    await expect(
      isPanayarSubsidyAvailableForUser(db, userId, {
        hasUserSpendableCredit: true,
        personalWalletActive: true,
      }),
    ).resolves.toBe(false);

    // Mode off returns false
    process.env.AICO_PANAYAR_WALLET_MODE = 'off';
    await expect(
      isPanayarSubsidyAvailableForUser(db, userId, {
        hasUserSpendableCredit: false,
        personalWalletActive: true,
      }),
    ).resolves.toBe(false);
  });
});
