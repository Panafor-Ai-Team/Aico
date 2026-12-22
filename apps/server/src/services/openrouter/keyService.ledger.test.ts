// @vitest-environment node
import type { LobeChatDatabase } from '@lobechat/database';
import { getTestDB } from '@lobechat/database/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { cleanupAicoTables, seedUsers } from '@/database/models/__tests__/aico.phase2.helpers';
import { OrganizationModel, reclaimSnapshotOf } from '@/database/models/organization';
import { memberBudgets, organizations, userWallets } from '@/database/schemas/aicoOrganization';
import { billedUsageFromCapacity } from '@/database/utils/aicoMoney';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';
import type { ManagedProviderClient } from '@/server/services/managedProvider';

import { reconcileKeyEffect } from './keyGrant';
import { AicoOpenRouterKeyService } from './keyService';

vi.hoisted(() => {
  process.env.KEY_VAULTS_SECRET ||= 'LA7n9k3JdEcbSgml2sxfw+4TV1AzaaFU5+R176aQz4s=';
});

const ledger = vi.hoisted(() => ({ authoritative: false, shared: false }));

vi.mock('@/server/services/aico/ledger/config', () => ({
  isSharedInferenceKey: () => ledger.shared,
}));

vi.mock('@/server/services/aico/ledger/state', () => ({
  isLedgerAuthoritative: async () => ledger.authoritative,
}));

const makeProvider = () => {
  const provider = {
    capabilities: {
      nativePeriodicLimits: false,
      readKeyBySecret: true,
      revoke: false,
      updateLimit: false,
    },
    createKey: vi.fn(async () => {
      throw new Error('createKey must not be called');
    }),
    getAccountBalanceUsd: vi.fn(async () => 1000),
    getKey: vi.fn(async (credential: { hash: string }) => ({
      disabled: false,
      hash: credential.hash,
      limit: null,
      limitRemaining: 0.5,
      name: 'k',
      usage: 0,
      usageDaily: null,
      usageMonthly: null,
      usageWeekly: null,
    })),
    providerId: 'cheapvibecode' as const,
    updateKey: vi.fn(),
  };
  return provider;
};

const userId = 'ledger-keys-user';
let db: LobeChatDatabase;
let provider: ReturnType<typeof makeProvider>;
let keys: AicoOpenRouterKeyService;

beforeEach(async () => {
  ledger.authoritative = false;
  ledger.shared = false;
  db = await getTestDB();
  await cleanupAicoTables(db);
  await seedUsers(db, [{ email: 'ledger-keys@example.com', id: userId }]);
  provider = makeProvider();
  keys = new AicoOpenRouterKeyService(db, provider as unknown as ManagedProviderClient);
});

const seedBudget = async (values: Partial<typeof memberBudgets.$inferInsert>) => {
  const orgModel = new OrganizationModel(db);
  const org = await orgModel.createOrganization({ name: 'Ledger Keys Org', ownerUserId: userId });
  const me = (await orgModel.listMembers(org.id)).find((m) => m.userId === userId)!;
  await db.insert(memberBudgets).values({
    orgId: org.id,
    orgMemberId: me.id,
    periodAmountMicroUsd: 1_000_000,
    ...values,
  });
  return { orgId: org.id, orgMemberId: me.id };
};

describe('AicoOpenRouterKeyService in shared-key mode', () => {
  it('never touches the management client when ensuring keys', async () => {
    ledger.shared = true;
    await db.insert(userWallets).values({
      balanceMicroUsd: 1_000_000,
      rawCapacityMicroUsd: 1_000_000,
      userId,
    });
    const { orgMemberId } = await seedBudget({});

    await expect(keys.ensureUserKey(userId)).resolves.toEqual({ created: false, keyId: null });
    await expect(keys.ensureTrialKey(userId, 1_000_000)).resolves.toEqual({
      created: false,
      keyId: null,
    });
    await expect(keys.ensureMemberKey(orgMemberId)).resolves.toEqual({
      created: false,
      keyId: null,
    });
    expect(provider.createKey).not.toHaveBeenCalled();
    expect(provider.getKey).not.toHaveBeenCalled();
  });

  it('refuses to mint through any internal path', async () => {
    ledger.shared = true;
    const mint = (
      keys as unknown as {
        createAndPersistUserKey: (p: {
          limitUsd: number;
          name: string;
          userId: string;
        }) => Promise<unknown>;
      }
    ).createAndPersistUserKey.bind(keys);

    await expect(mint({ limitUsd: 1, name: 'x', userId })).rejects.toThrow(
      'SHARED_INFERENCE_KEY_MODE',
    );
    expect(provider.createKey).not.toHaveBeenCalled();
  });
});

describe('AicoOpenRouterKeyService under the authoritative ledger', () => {
  beforeEach(() => {
    ledger.authoritative = true;
  });

  it('reads wallet remaining from ledger columns, counting open holds', async () => {
    await db.insert(userWallets).values({
      balanceMicroUsd: 1_000_000,
      openrouterKeyId: 'cvc_1',
      rawCapacityMicroUsd: 800_000,
      rawHeldMicroUsd: 100_000,
      rawUsedMicroUsd: 200_000,
      userId,
    });

    const committed = billedUsageFromCapacity({
      balanceMicroUsd: 1_000_000,
      fallbackBp: 12_500,
      rawCapacityMicroUsd: 800_000,
      rawUsageMicroUsd: 300_000,
    });
    const usage = billedUsageFromCapacity({
      balanceMicroUsd: 1_000_000,
      fallbackBp: 12_500,
      rawCapacityMicroUsd: 800_000,
      rawUsageMicroUsd: 200_000,
    });

    await expect(keys.getUserRemaining(userId)).resolves.toEqual({
      remainingMicroUsd: 1_000_000 - committed,
      usageKnown: true,
      usageMicroUsd: usage,
    });
    expect(provider.getKey).not.toHaveBeenCalled();
  });

  it('peeks, settles and reclaims a keyless budget net of held spend', async () => {
    const params = await seedBudget({
      heldMicroUsd: 300_000,
      pendingPeriodAmountMicroUsd: 50_000,
      settledUsageMicroUsd: 200_000,
    });

    await expect(keys.peekMemberRemaining(params)).resolves.toEqual({
      keyId: null,
      keyProviderId: null,
      remainingMicroUsd: 550_000,
      usageMicroUsd: 500_000,
    });
    await expect(keys.settleMemberPeriod(params.orgMemberId)).resolves.toEqual({
      nextCycleBaselineMicroUsd: 0,
      remainingMicroUsd: 500_000,
      usageMicroUsd: 500_000,
    });
    await expect(keys.reclaimMemberKey(params)).resolves.toEqual({
      remainingMicroUsd: 550_000,
      usageMicroUsd: 500_000,
    });
    expect(provider.updateKey).not.toHaveBeenCalled();
    expect(provider.getKey).not.toHaveBeenCalled();
  });

  it('queues the current revision if a delayed freeze overtakes a same-key grant', async () => {
    provider.capabilities.updateLimit = true;
    provider.capabilities.readKeyBySecret = false;
    const params = await seedBudget({
      openrouterKeyId: 'cvc_m',
      managedKeyProviderId: 'cheapvibecode',
      grantRevision: 2,
    });
    const budget = await new OrganizationModel(db).getMemberBudgetForOrg(params);
    provider.updateKey.mockImplementationOnce(async () => {
      await db.update(memberBudgets).set({ grantRevision: 3 });
    });
    await keys.reclaimMemberKey({ ...params, expected: reclaimSnapshotOf(budget!) });
    expect(provider.updateKey).toHaveBeenCalledOnce();
    expect(await db.query.aicoKeyOutbox.findMany()).toMatchObject([
      {
        ...params,
        action: 'sync_member_key',
        payload: { budgetId: budget!.id, revision: 3, generation: 1 },
      },
    ]);
  });

  it('repairs a reactivation that overtakes the final freeze', async () => {
    const params = await seedBudget({ openrouterKeyId: 'cvc_m' });
    const original = (await new OrganizationModel(db).getMemberBudgetForOrg(params))!;
    await db.update(organizations).set({ status: 'suspended' });
    const freeze = vi.fn(async () => {
      await db.update(organizations).set({ status: 'active' });
    });
    await reconcileKeyEffect(db, original, freeze);
    expect(freeze).toHaveBeenCalledOnce();
    expect(await db.query.aicoKeyOutbox.findMany()).toMatchObject([
      {
        ...params,
        action: 'sync_member_key',
        payload: { budgetId: original.id, revision: original.grantRevision },
      },
    ]);
  });

  it('does not publish a mint completed after the organization was deleted', async () => {
    const params = await seedBudget({ reservedMicroUsd: 1000000 });
    const model = new OrganizationModel(db);
    const original = (await model.getMemberBudgetForOrg(params))!;
    await model.softDeleteOrganization({
      orgId: params.orgId,
      confirmName: 'Ledger Keys Org',
      createdByUserId: userId,
    });
    const saved = await model.updateMemberOpenRouterKey({
      original,
      orgMemberId: params.orgMemberId,
      keyId: 'late',
      ciphertext: 'test',
    });
    expect(saved).toBeUndefined();
    expect((await model.getMemberBudgetForOrg(params))?.openrouterKeyId).toBeNull();
    expect(await db.query.aicoKeyOutbox.findMany()).toMatchObject([
      {
        ...params,
        action: 'reclaim_member',
        payload: { reason: 'org_deleted', expected: { openrouterKeyId: null } },
      },
    ]);
  });

  it('rejects a stale reclaim before touching the replacement credential', async () => {
    const params = await seedBudget({ openrouterKeyId: 'new-key', grantRevision: 3 });
    const budget = await new OrganizationModel(db).getMemberBudgetForOrg(params);
    const snapshot = reclaimSnapshotOf(budget!);
    for (const stale of [
      { grantRevision: 2 },
      { openrouterKeyId: 'old-key' },
      { budgetId: 'other' },
      { issuer: 'other' },
    ]) {
      await expect(
        keys.reclaimMemberKey({ ...params, expected: { ...snapshot, ...stale } }),
      ).rejects.toThrow('BUDGET_CHANGED_DURING_RECLAIM');
    }
    expect(provider.updateKey).not.toHaveBeenCalled();
    expect(provider.getKey).not.toHaveBeenCalled();
  });

  it('does not sync member usage from a key', async () => {
    const { orgMemberId } = await seedBudget({ openrouterKeyId: 'cvc_m' });
    await expect(keys.syncMemberCycleUsage(orgMemberId)).resolves.toBeNull();
    expect(provider.getKey).not.toHaveBeenCalled();
  });
});

describe('C4: the next cycle starts from the key counter, not from zero', () => {
  // A $5 key on a gateway whose counter never resets, with $3 already spent on it.
  const KEY_LIMIT_MICRO = 5_000_000;
  const seedCvcBudget = async () => {
    ledger.authoritative = true;
    const gateKeeper = await KeyVaultsGateKeeper.initWithEnvKey();
    return seedBudget({
      managedKeyLimitMicroUsd: KEY_LIMIT_MICRO,
      managedKeyProviderId: 'cheapvibecode',
      openrouterKeyCiphertext: await gateKeeper.encrypt('sk-cvc-c4'),
      openrouterKeyId: 'cvc_c4',
      settledUsageMicroUsd: 200_000,
    });
  };
  const frozenRead = (remainingUsd: number | null) => {
    provider.capabilities.revoke = true;
    provider.updateKey.mockResolvedValue({
      disabled: true,
      hash: 'cvc_c4',
      limit: null,
      limitRemaining: remainingUsd,
      name: 'k',
      usage: 0,
      usageDaily: null,
      usageMonthly: null,
      usageWeekly: null,
    } as never);
  };

  it('reads the frozen key and baselines the new cycle at the counter, keeping ledger money figures', async () => {
    const { orgMemberId } = await seedCvcBudget();
    frozenRead(2); // $2 left of $5 → $3 spent

    await expect(keys.settleMemberPeriod(orgMemberId)).resolves.toEqual({
      nextCycleBaselineMicroUsd: 3_000_000,
      remainingMicroUsd: 800_000,
      usageMicroUsd: 200_000,
    });
    // The frozen-read path (revoke capability): a same-state edit, not getKey.
    expect(provider.updateKey).toHaveBeenCalledTimes(1);
    expect(provider.getKey).not.toHaveBeenCalled();
  });

  it('reads the key through getKey when the provider cannot freeze by secret', async () => {
    const { orgMemberId } = await seedCvcBudget();
    // makeProvider's default: revoke false, getKey reports $0.5 left → $4.5 spent.

    const settled = await keys.settleMemberPeriod(orgMemberId);

    expect(settled?.nextCycleBaselineMicroUsd).toBe(4_500_000);
    expect(provider.getKey).toHaveBeenCalledTimes(1);
    expect(provider.updateKey).not.toHaveBeenCalled();
  });

  it('keeps a zero baseline under the shared key or native periodic limits', async () => {
    const { orgMemberId } = await seedCvcBudget();
    frozenRead(2);

    ledger.shared = true;
    expect((await keys.settleMemberPeriod(orgMemberId))?.nextCycleBaselineMicroUsd).toBe(0);
    ledger.shared = false;

    provider.capabilities.nativePeriodicLimits = true;
    expect((await keys.settleMemberPeriod(orgMemberId))?.nextCycleBaselineMicroUsd).toBe(0);
    expect(provider.updateKey).not.toHaveBeenCalled();
  });

  it('falls back to the stored key limit when the frozen read fails', async () => {
    const { orgMemberId } = await seedCvcBudget();
    provider.capabilities.revoke = true;
    provider.updateKey.mockRejectedValue(new Error('CVC down'));

    const settled = await keys.settleMemberPeriod(orgMemberId);

    // Assume the key is spent: a free cycle bounded by the key's own limit beats
    // billing the closing cycle a second time.
    expect(settled?.nextCycleBaselineMicroUsd).toBe(KEY_LIMIT_MICRO);
    expect(settled?.remainingMicroUsd).toBe(800_000);
  });
});

describe('readWalletRawUsage', () => {
  const wallet = (values: Partial<typeof userWallets.$inferInsert>) =>
    db.insert(userWallets).values({
      balanceMicroUsd: 1_000_000,
      rawCapacityMicroUsd: 800_000,
      rawUsageBeforeKeyMicroUsd: 50_000,
      settledUsageMicroUsd: 500_000,
      userId,
      ...values,
    });
  // ceil(500_000 settled × 800_000 capacity / 1_000_000 balance)
  const fallback = { degraded: true, rawUsedMicroUsd: 400_000 };

  it('reads carried-over spend for a keyless wallet', async () => {
    await wallet({});
    await expect(keys.readWalletRawUsage(userId)).resolves.toEqual({
      degraded: false,
      rawUsedMicroUsd: 50_000,
    });
  });

  it('degrades for a stale or foreign key without reading it', async () => {
    await wallet({ managedKeyProviderId: 'openrouter', openrouterKeyId: 'or_1' });
    await expect(keys.readWalletRawUsage(userId)).resolves.toEqual(fallback);
    expect(provider.getKey).not.toHaveBeenCalled();
  });

  it('adds live spend on the current key', async () => {
    await wallet({
      managedKeyLimitMicroUsd: 800_000,
      managedKeyProviderId: 'cheapvibecode',
      openrouterKeyId: 'cvc_1',
    });
    // limit 800_000 − remaining 500_000 = 300_000 on the key, plus 50_000 before it.
    await expect(keys.readWalletRawUsage(userId)).resolves.toEqual({
      degraded: false,
      rawUsedMicroUsd: 350_000,
    });
  });

  it('degrades when the key has no recorded limit', async () => {
    await wallet({ managedKeyProviderId: 'cheapvibecode', openrouterKeyId: 'cvc_1' });
    await expect(keys.readWalletRawUsage(userId)).resolves.toEqual(fallback);
  });

  it('degrades on a permanent key error and throws on a transient one', async () => {
    await wallet({
      managedKeyLimitMicroUsd: 800_000,
      managedKeyProviderId: 'cheapvibecode',
      openrouterKeyId: 'cvc_1',
    });

    provider.getKey.mockRejectedValueOnce(new Error('CheapVibeCode API 404: Not Found'));
    await expect(keys.readWalletRawUsage(userId)).resolves.toEqual(fallback);

    provider.getKey.mockRejectedValueOnce(new Error('CheapVibeCode API 503: Service Unavailable'));
    await expect(keys.readWalletRawUsage(userId)).rejects.toThrow('503');
  });
});
