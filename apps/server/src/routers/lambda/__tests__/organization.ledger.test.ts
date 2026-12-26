// @vitest-environment node
import type { LobeChatDatabase } from '@lobechat/database';
import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { cleanupAicoTables, seedUsers } from '@/database/models/__tests__/aico.phase2.helpers';
import { AicoUsageLedgerModel } from '@/database/models/aicoUsageLedger';
import { OrganizationModel } from '@/database/models/organization';
import { aicoSecurityAuditLogs, users } from '@/database/schemas';
import {
  aicoKeyOutbox,
  memberBudgets,
  platformAdminUsers,
  userWallets,
  walletTransactions,
} from '@/database/schemas/aicoOrganization';
import { microUsdToDecimalString } from '@/database/utils/aicoMoney';
import type * as AicoEnvironment from '@/envs/aico';
import {
  executeOrgBudgetSweep,
  previewOrgBudgetSweep,
} from '@/server/services/aico/orgBudgetSweep';
import { reclaimOutbox } from '@/server/services/aico/renewal/recovery';
import { AicoOpenRouterKeyService } from '@/server/services/openrouter/keyService';

import { aicoBillingRouter } from '../aicoBilling';
import { organizationRouter } from '../organization';
import { platformAdminRouter } from '../platformAdmin';
import { createAdminContext, createTestContext } from './integration/setup';

let testDB: LobeChatDatabase;
vi.mock('@/database/core/db-adaptor', () => ({
  getServerDB: vi.fn(() => testDB),
}));

vi.mock('@/server/services/email', () => ({
  EmailService: class {
    sendMail = h.sendMail;
  },
}));

vi.mock('@/server/services/sms', () => ({
  SmsService: class {
    sendSms = vi.fn().mockResolvedValue(undefined);
  },
}));

const h = vi.hoisted(() => ({
  sendMail: vi.fn().mockResolvedValue(undefined),
  archive: false,
  workspace: false,
  managerChat: false,
  financialMutations: false,
  paused: false,
  assistants: false,
  authoritative: false,
  ensureMemberKey: vi.fn(),
  reclaimMemberKey: vi.fn(),
  shared: false,
}));

vi.mock('@/envs/aico', async (importOriginal) => {
  const mod = await importOriginal<typeof AicoEnvironment>();
  return {
    ...mod,
    aicoEnv: {
      ...mod.aicoEnv,
      get AICO_ORG_AI_MANAGER_ENABLED() {
        return h.workspace;
      },
      get AICO_ORG_REPORTS_ENABLED() {
        return h.workspace;
      },
      get AICO_ORG_AI_MANAGER_CHAT_ENABLED() {
        return h.managerChat;
      },
      get AICO_ORG_WORKSPACE() {
        return h.workspace;
      },
      get AICO_ORG_FINANCIAL_MUTATIONS() {
        return h.financialMutations;
      },
      get AICO_ORG_USAGE_ATTRIBUTION() {
        return h.assistants;
      },
      get AICO_ORG_ASSISTANT_RUNS() {
        return h.assistants;
      },
      get AICO_ORG_TEAM_ARCHIVE() {
        return h.archive;
      },
    },
  };
});

vi.mock('@/server/services/aico/ledger/config', () => ({
  isSharedInferenceKey: () => h.shared,
}));

vi.mock('@/server/services/aico/ledger/state', () => ({
  isLedgerAuthoritative: async () => h.authoritative,
  isLedgerPaused: async () => h.paused,
}));

vi.mock('@/server/services/openrouter/keyService', () => ({
  AicoOpenRouterKeyService: class {
    ensureMemberKey = h.ensureMemberKey;
    reclaimMemberKey = h.reclaimMemberKey;
  },
}));

const ownerId = 'ledger-org-router-owner';
const operatorId = 'ledger-org-router-operator';
const usd = (n: number) => Math.round(n * 1_000_000);

beforeEach(async () => {
  h.archive = false;
  h.workspace = false;
  h.managerChat = false;
  h.financialMutations = false;
  h.paused = false;
  h.assistants = false;
  h.authoritative = false;
  h.shared = false;
  h.ensureMemberKey.mockReset().mockResolvedValue({ created: false, keyId: null });
  // The key estimate claims the whole $5 cap is unspent.
  h.reclaimMemberKey.mockReset().mockResolvedValue({ remainingMicroUsd: usd(5), usageMicroUsd: 0 });
  testDB = await getTestDB();
  await testDB.delete(platformAdminUsers);
  await cleanupAicoTables(testDB);
  await seedUsers(testDB, [{ email: 'ledger-org-router@example.com', id: ownerId }]);
});

it('renders the organization name as text in the invitation', async () => {
  const org = await new OrganizationModel(testDB).createOrganization({
    name: 'R&D <North>',
    ownerUserId: ownerId,
  });
  const caller = organizationRouter.createCaller(createTestContext(ownerId));
  await caller.inviteMember({ orgId: org.id, email: 'recipient@example.com', role: 'member' });
  expect(h.sendMail).toHaveBeenCalledWith(
    expect.objectContaining({
      html: expect.stringContaining('R&amp;D &lt;North&gt;'),
      text: expect.stringContaining('R&D <North>'),
    }),
  );
});

/** A keyless $5 budget with $1 settled and $1.5 held on an org the user owns. */
const seedBudget = async () => {
  const orgModel = new OrganizationModel(testDB);
  const org = await orgModel.createOrganization({
    name: 'Ledger Org Router',
    ownerUserId: ownerId,
  });
  const me = (await orgModel.listMembers(org.id)).find((m) => m.userId === ownerId)!;
  await testDB.insert(memberBudgets).values({
    heldMicroUsd: usd(1.5),
    orgId: org.id,
    orgMemberId: me.id,
    periodAmountMicroUsd: usd(5),
    settledUsageMicroUsd: usd(1),
  });
  return { orgId: org.id, orgMemberId: me.id, orgModel };
};

describe('organization router under the usage ledger', () => {
  it('reports a keyless member budget as usable only under the shared key', async () => {
    const { orgId, orgMemberId } = await seedBudget();
    const caller = organizationRouter.createCaller(createTestContext(ownerId));

    expect((await caller.getMemberBudget({ orgId, orgMemberId }))?.hasManagedKey).toBe(false);
    h.shared = true;
    expect((await caller.getMemberBudget({ orgId, orgMemberId }))?.hasManagedKey).toBe(true);
  });

  it('revokes a budget crediting cycle minus settled minus held, not the key estimate', async () => {
    h.authoritative = true;
    const { orgId, orgMemberId, orgModel } = await seedBudget();
    const before = Number((await orgModel.getById(orgId))!.walletBalanceMicroUsd);
    const caller = organizationRouter.createCaller(createTestContext(ownerId));

    const { grant } = (await caller.getMemberBudget({ orgId, orgMemberId }))!;
    const result = await caller.revokeMemberBudget({ orgId, orgMemberId, grant });
    expect(result.reclaimedMicroUsd).toBe(String(usd(2.5)));
    expect(result.reclaimedUsd).toBe(microUsdToDecimalString(usd(2.5)));

    const after = Number((await orgModel.getById(orgId))!.walletBalanceMicroUsd);
    expect(after - before).toBe(usd(2.5));
    await orgModel.allocateMemberCredit({
      orgId,
      orgMemberId,
      period: 'monthly',
      periodAmountMicroUsd: usd(1),
      createdByUserId: ownerId,
    });
    await expect(caller.revokeMemberBudget({ orgId, orgMemberId, grant })).resolves.toEqual(result);
    expect(h.reclaimMemberKey).toHaveBeenCalledTimes(1);
    expect((await orgModel.getMemberBudgetForOrg({ orgId, orgMemberId }))?.isActive).toBe(true);
    await expect(caller.revokeMemberBudget({ orgId, orgMemberId })).rejects.toThrow(
      'REFRESH_GRANT_REQUIRED',
    );
  });

  it('replays a manager receipt after removal without another provider call', async () => {
    const { orgId, orgModel } = await seedBudget();
    h.authoritative = true;
    await seedUsers(testDB, [{ id: operatorId, email: 'member@example.invalid' }]);
    const member = await orgModel.assignManager({ orgId, userId: operatorId, role: 'member' });
    await testDB
      .insert(memberBudgets)
      .values({ orgId, orgMemberId: member.id, periodAmountMicroUsd: usd(1) });
    const caller = organizationRouter.createCaller(createTestContext(ownerId));
    const input = { orgId, orgMemberId: member.id };
    const { grant } = (await caller.getMemberBudget(input))!;
    const receipt = await caller.revokeMemberBudget({ ...input, grant });
    await orgModel.removeMember({ orgId, memberId: member.id });
    await orgModel.finalizeMemberRevocation(member.id, member.membershipGeneration);
    await expect(caller.revokeMemberBudget({ ...input, grant })).resolves.toEqual(receipt);
    await expect(caller.revokeMemberBudget({ ...input, grant: 'invalid' })).rejects.toThrow(
      'MEMBER_NOT_FOUND',
    );
    expect(h.reclaimMemberKey).toHaveBeenCalledTimes(1);
  });

  it('fences spending before a freeze and can recover once after the manager leaves', async () => {
    const { orgId, orgMemberId, orgModel } = await seedBudget();
    await seedUsers(testDB, [{ email: 'departing@example.invalid', id: operatorId }]);
    await orgModel.assignManager({ orgId, userId: operatorId, role: 'admin' });
    const caller = organizationRouter.createCaller(createTestContext(operatorId));
    const [grant] = await testDB
      .update(memberBudgets)
      .set({ openrouterKeyId: 'fixture-1' })
      .where(eq(memberBudgets.orgMemberId, orgMemberId))
      .returning();
    h.reclaimMemberKey.mockImplementationOnce(async () => {
      expect(await orgModel.getMemberBudgetForOrg({ orgId, orgMemberId })).toMatchObject({
        isActive: false,
        renewalStatus: 'reclaim_pending',
      });
      const [job] = await testDB.select().from(aicoKeyOutbox);
      expect(job).toMatchObject({
        orgId,
        orgMemberId,
        status: 'pending',
        action: 'reclaim_member',
        payload: {
          createdByUserId: operatorId,
          reason: 'direct_revoke',
          expected: {
            budgetId: grant.id,
            grantRevision: grant.grantRevision + 1,
            openrouterKeyId: 'fixture-1',
          },
        },
      });
      throw new Error('UNKNOWN_FREEZE_RESULT');
    });
    const roster = await caller.listMembers({ orgId });
    await expect(
      caller.revokeMemberBudget({
        orgId,
        orgMemberId,
        grant: roster.members.find((m) => m.id === orgMemberId)?.grant,
      }),
    ).rejects.toThrow('UNKNOWN_FREEZE_RESULT');
    expect((await orgModel.getById(orgId))!.walletBalanceMicroUsd).toBe(0);
    const [row] = await testDB.select().from(aicoKeyOutbox);
    expect(row.status).toBe('pending');
    await expect(
      orgModel.allocateMemberCredit({
        orgId,
        orgMemberId,
        period: 'monthly',
        periodAmountMicroUsd: usd(5),
        createdByUserId: ownerId,
      }),
    ).rejects.toThrow('RECLAIM_PENDING');
    const sweep = { db: testDB, orgId, actorUserId: ownerId, batchId: 'overlap' };
    expect(
      (await previewOrgBudgetSweep(sweep)).rows.find((r) => r.memberId === orgMemberId)?.skipReason,
    ).toBe('reclaim-pending');
    expect((await executeOrgBudgetSweep(sweep)).totalReclaimedMicroUsd).toBe(0);
    expect(h.reclaimMemberKey).toHaveBeenCalledTimes(1);
    await expect(
      orgModel.reclaimMemberRemainingCredit({
        orgId,
        orgMemberId,
        remainingMicroUsd: 0,
        useLedgerRemaining: true,
      }),
    ).rejects.toThrow('RECLAIM_PENDING');
    await testDB.delete(users).where(eq(users.id, operatorId));
    const replay = () =>
      reclaimOutbox({
        db: testDB,
        orgModel,
        row,
        keyService: new AicoOpenRouterKeyService(testDB),
      });
    h.reclaimMemberKey.mockResolvedValueOnce(null);
    await expect(replay()).rejects.toThrow('RECLAIM_MANUAL_REVIEW');
    h.authoritative = true;
    await replay();
    await replay();
    expect((await orgModel.getById(orgId))!.walletBalanceMicroUsd).toBe(usd(2.5));
    expect(
      await testDB.select().from(walletTransactions).where(eq(walletTransactions.orgId, orgId)),
    ).toMatchObject([{ createdByUserId: null, amountMicroUsd: usd(2.5) }]);
    const logs = await testDB
      .select()
      .from(aicoSecurityAuditLogs)
      .where(eq(aicoSecurityAuditLogs.organizationId, orgId));
    expect(logs.filter((l) => l.action === 'org.key.reclaim_member')).toMatchObject([
      { source: 'job', actorUserId: null, metadata: { remainingMicroUsd: usd(2.5) } },
    ]);
  });

  it('allocateMemberCredit reports a key-mint failure instead of throwing after commit', async () => {
    const orgModel = new OrganizationModel(testDB);
    const org = await orgModel.createOrganization({ name: 'Key Fail Co', ownerUserId: ownerId });
    await orgModel.addManualCredit({
      amountMicroUsd: usd(10),
      amountToman: 500_000,
      createdByUserId: ownerId,
      description: 'fund',
      fxRateTomanPerUsd: 50_000,
      orgId: org.id,
      type: 'topup',
    });
    const me = (await orgModel.listMembers(org.id)).find((m) => m.userId === ownerId)!;
    h.ensureMemberKey.mockRejectedValueOnce(new Error('Control plane proxy 500'));
    const caller = organizationRouter.createCaller(createTestContext(ownerId));

    const result = await caller.allocateMemberCredit({
      amountMicroUsd: String(usd(5)),
      orgId: org.id,
      orgMemberId: me.id,
      period: 'monthly',
    });

    expect(result.keyProvisioned).toBe(false);
    expect(result.keyProvisionError).toBe('PROVIDER_UNAVAILABLE');
    // The quota landed despite the key failure — no silent double-allocate trap.
    const budget = await orgModel.getMemberBudgetForOrg({ orgId: org.id, orgMemberId: me.id });
    expect(Number(budget?.periodAmountMicroUsd)).toBe(usd(5));
  });

  it('D3: a key push that failed or could not be verified is queued for retry', async () => {
    const orgModel = new OrganizationModel(testDB);
    const org = await orgModel.createOrganization({ name: 'Retry Co', ownerUserId: ownerId });
    await orgModel.addManualCredit({
      amountMicroUsd: usd(20),
      amountToman: 1_000_000,
      createdByUserId: ownerId,
      description: 'fund',
      fxRateTomanPerUsd: 50_000,
      orgId: org.id,
      type: 'topup',
    });
    const me = (await orgModel.listMembers(org.id)).find((m) => m.userId === ownerId)!;
    const caller = organizationRouter.createCaller(createTestContext(ownerId));
    const allocate = (amountUsd: number) =>
      caller.allocateMemberCredit({
        amountMicroUsd: String(usd(amountUsd)),
        orgId: org.id,
        orgMemberId: me.id,
        period: 'monthly',
      });
    const queued = () =>
      testDB.query.aicoKeyOutbox.findMany({ where: eq(aicoKeyOutbox.orgMemberId, me.id) });

    h.ensureMemberKey.mockResolvedValueOnce({ created: false, keyId: 'k1' });
    await allocate(5);
    expect(await queued()).toHaveLength(0);

    h.ensureMemberKey.mockRejectedValueOnce(new Error('Control plane proxy 500'));
    await allocate(6);
    h.ensureMemberKey.mockResolvedValueOnce({ created: false, keyId: 'k1', unverified: true });
    await allocate(7);

    const rows = await queued();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.action === 'sync_member_key' && r.status === 'pending')).toBe(true);
    expect(rows[0].orgId).toBe(org.id);
  });
});

describe('platform admin router under the shared key', () => {
  it('lists a keyless wallet as having a managed key', async () => {
    await testDB.insert(platformAdminUsers).values({
      email: 'operator@ledger.test',
      id: operatorId,
      passwordHash: 'unusable:test',
    });
    await testDB.insert(userWallets).values({ balanceMicroUsd: usd(1), userId: ownerId });
    const caller = platformAdminRouter.createCaller(createAdminContext(operatorId));

    const row = () => caller.listUserWallets().then((w) => w.find((r) => r.userId === ownerId));
    expect((await row())?.hasManagedKey).toBe(false);
    h.shared = true;
    expect((await row())?.hasManagedKey).toBe(true);
  });

  it('N12: a placeholder key id is not listed as a provisioned key', async () => {
    await testDB.insert(platformAdminUsers).values({
      email: 'operator-n12@ledger.test',
      id: operatorId,
      passwordHash: 'unusable:test',
    });
    await testDB
      .insert(userWallets)
      .values({ balanceMicroUsd: usd(1), openrouterKeyId: 'mock_placeholder_1', userId: ownerId });
    const caller = platformAdminRouter.createCaller(createAdminContext(operatorId));

    const row = (await caller.listUserWallets()).find((r) => r.userId === ownerId);

    expect(row?.hasManagedKey).toBe(false);
  });

  it('C6: platform totals cover every wallet and transaction, not the newest 200', async () => {
    await testDB.insert(platformAdminUsers).values({
      email: 'operator-totals@ledger.test',
      id: operatorId,
      passwordHash: 'unusable:test',
    });
    const count = 205;
    const ids = Array.from({ length: count }, (_, i) => `c6-user-${i}`);
    await testDB.insert(users).values(ids.map((id) => ({ email: `${id}@c6.test`, id })));
    await testDB.insert(userWallets).values(ids.map((userId) => ({ balanceMicroUsd: 2, userId })));
    await testDB.insert(walletTransactions).values(
      ids.map((userId) => ({
        amountMicroUsd: 3,
        amountToman: 5,
        type: 'topup',
        userId,
      })),
    );
    const caller = platformAdminRouter.createCaller(createAdminContext(operatorId));

    try {
      const totals = await caller.getPlatformFinancials();

      expect(totals.b2cWalletCount).toBe(count);
      expect(totals.b2cBalanceMicroUsd).toBe(String(count * 2));
      expect(totals.totalRevenueToman).toBe(String(count * 5));
      expect(totals.recentTransactions.length).toBeLessThanOrEqual(50);
    } finally {
      // Other files share this database; a failed assertion must not leave 205
      // wallets behind for them.
      await testDB.delete(walletTransactions);
      await testDB.delete(userWallets);
      await testDB.delete(users);
    }
  });
});

describe('N10: usage reports separate measured spend from an estimate', () => {
  const HOLD_RAW = 300_000;
  const USED_RAW = 50_000;
  // 1.2x, the multiplier the holds below are placed at.
  const billed = (raw: number) => Math.ceil((raw * 12_000) / 10_000);

  /** Two shadow calls for the owner: one measured, one aborted without a figure. */
  const seedShadowCalls = async () => {
    await testDB.insert(platformAdminUsers).values({
      email: 'operator-n10@ledger.test',
      id: operatorId,
      passwordHash: 'unusable:test',
    });
    await testDB.insert(userWallets).values({
      balanceMicroUsd: usd(9),
      rawCapacityMicroUsd: usd(8),
      userId: ownerId,
    });
    const ledger = new AicoUsageLedgerModel(testDB);
    for (const reason of ['usage', 'estimate_aborted'] as const) {
      const holdId = await ledger.recordShadowHold({
        billingSource: 'personal',
        estInputTokens: 1000,
        holdRawMicroUsd: HOLD_RAW,
        maxOpenHolds: 6,
        maxOutputTokens: 32_000,
        modelId: 'glm-5.3-flash',
        modelMultiplierBp: 10_000,
        multiplierBp: 12_000,
        operation: 'chat',
        pricedModelId: 'glm-5.3-flash',
        refuseReason: null,
        subject: { type: 'wallet', userId: ownerId },
        ttlSeconds: 900,
        wouldRefuse: false,
      });
      await ledger.settleHold(holdId, {
        ...(reason === 'usage' ? { chargedRawMicroUsd: USED_RAW } : {}),
        reason,
        tokens: { completion: 10, prompt: 20, reasoning: 0, total: 30 },
      });
    }
  };

  it('a user sees the metered cost, and the aborted call is marked as an estimate', async () => {
    await seedShadowCalls();
    const caller = aicoBillingRouter.createCaller(createTestContext(ownerId));

    const rows = await caller.getMyUsage();

    const measured = rows.find((r) => !r.costEstimated)!;
    const estimated = rows.find((r) => r.costEstimated)!;
    expect(measured.costMicroUsd).toBe(String(billed(USED_RAW)));
    expect(estimated.costMicroUsd).toBe('0');
    expect(estimated.settlementStatus).toBe('shadow');
  });

  it('platform cost and margin use measured spend; the estimate is reported apart', async () => {
    await seedShadowCalls();
    const caller = platformAdminRouter.createCaller(createAdminContext(operatorId));

    const totals = await caller.getPlatformFinancials();

    expect(totals.totalOpenRouterCostMicroUsd).toBe(String(billed(USED_RAW)));
    expect(totals.unmeasuredCostMicroUsd).toBe(String(billed(HOLD_RAW)));
  });

  it('the low-balance monitor keeps counting the upper bound', async () => {
    await seedShadowCalls();
    const caller = platformAdminRouter.createCaller(createAdminContext(operatorId));

    const status = await caller.getMasterAccountStatus();

    expect(status.totalObservedUsageUsd).toBe(
      microUsdToDecimalString(billed(USED_RAW) + billed(HOLD_RAW)),
    );
  });
});

describe('N11/PH: history shows what the wallet did, on the right wallet', () => {
  const today = () => new Date().toISOString().slice(0, 10);

  /** Fund $20, give the owner $5, then lower it to $2: the org gets $3 back. */
  const seedAllocateThenReduce = async () => {
    const orgModel = new OrganizationModel(testDB);
    const org = await orgModel.createOrganization({ name: 'History Co', ownerUserId: ownerId });
    await orgModel.addManualCredit({
      amountMicroUsd: usd(20),
      amountToman: 1_000_000,
      createdByUserId: ownerId,
      description: 'fund',
      fxRateTomanPerUsd: 50_000,
      orgId: org.id,
      type: 'topup',
    });
    const me = (await orgModel.listMembers(org.id)).find((m) => m.userId === ownerId)!;
    const caller = organizationRouter.createCaller(createTestContext(ownerId));
    for (const amountUsd of [5, 2]) {
      await caller.allocateMemberCredit({
        amountMicroUsd: String(usd(amountUsd)),
        orgId: org.id,
        orgMemberId: me.id,
        period: 'monthly',
      });
    }
    return { caller, orgId: org.id };
  };

  it('org history: a reduction is money back, an allocation is money out, stored amounts unchanged', async () => {
    const { caller, orgId } = await seedAllocateThenReduce();

    const rows = await caller.getTransactionHistory({ from: today(), orgId, to: today() });
    const allocates = rows.filter((r) => r.type === 'allocate');
    const reduction = allocates.find((r) => r.amountMicroUsd === String(usd(3)))!;
    const allocation = allocates.find((r) => r.amountMicroUsd === String(usd(5)))!;

    expect(allocates).toHaveLength(2);
    // The stored amount is the member's view: positive for both.
    expect(reduction.amountUsd).toBe('3.000000');
    expect(reduction.walletChangeMicroUsd).toBe(String(usd(3)));
    expect(reduction.walletChangeUsd).toBe('3.000000');
    expect(Number(reduction.walletChangePi)).toBeGreaterThan(0);
    expect(allocation.walletChangeMicroUsd).toBe(String(-usd(5)));
    expect(allocation.walletChangeUsd).toBe('-5.000000');
    expect(Number(allocation.walletChangePi)).toBeLessThan(0);
    // The same size in π, opposite sign, for amounts of equal size.
    expect(Math.abs(Number(allocation.walletChangePi))).toBeGreaterThan(
      Math.abs(Number(reduction.walletChangePi)),
    );
  });

  it('platform view: recent transactions carry the same wallet change', async () => {
    await testDB.insert(platformAdminUsers).values({
      email: 'operator-n11@ledger.test',
      id: operatorId,
      passwordHash: 'unusable:test',
    });
    await seedAllocateThenReduce();
    const caller = platformAdminRouter.createCaller(createAdminContext(operatorId));

    const { recentTransactions } = await caller.getPlatformFinancials();
    const reduction = recentTransactions.find(
      (r) => r.type === 'allocate' && r.amountMicroUsd === String(usd(3)),
    )!;
    const allocation = recentTransactions.find(
      (r) => r.type === 'allocate' && r.amountMicroUsd === String(usd(5)),
    )!;

    expect(reduction.walletChangeMicroUsd).toBe(String(usd(3)));
    expect(allocation.walletChangeMicroUsd).toBe(String(-usd(5)));
    expect(allocation.walletChangeUsd).toBe('-5.000000');
    // The stored amount is left as it was.
    expect(allocation.amountUsd).toBe('5.000000');
  });

  it('PH: a member’s personal history does not list their organization rows', async () => {
    await seedAllocateThenReduce();
    await testDB.insert(userWallets).values({ balanceMicroUsd: usd(1), userId: ownerId });
    await testDB.insert(walletTransactions).values({
      amountMicroUsd: usd(1),
      amountToman: 0,
      balanceAfterMicroUsd: usd(1),
      balanceBeforeMicroUsd: 0,
      description: 'personal top-up',
      type: 'topup',
      userId: ownerId,
    });
    const caller = aicoBillingRouter.createCaller(createTestContext(ownerId));

    const mine = await caller.getMyTransactions();

    expect(mine.map((r) => r.type)).toEqual(['topup']);
  });
});

it('rejects an empty bulk replacement without losing the existing grants', async () => {
  const { orgId, orgModel } = await seedBudget();
  const [team] = await orgModel.listTeams(orgId);
  const caller = organizationRouter.createCaller(createTestContext(ownerId));
  const scope = { orgId, teamId: team.id };
  const modelIds = ['glm-5.3-flash', 'kling-video-v3'];
  await caller.setTeamModels({ ...scope, modelIds });
  await expect(caller.setTeamModels({ ...scope, modelIds: [] })).rejects.toMatchObject({
    code: 'BAD_REQUEST',
  });
  expect((await caller.listTeams({ orgId }))[0].modelIds.sort()).toEqual(modelIds);
});

it('only accepts explicit archive RPCs and preserves the default team', async () => {
  const model = new OrganizationModel(testDB);
  const { id: orgId } = await model.createOrganization({ name: 'Acme', ownerUserId: ownerId });
  const caller = organizationRouter.createCaller(createTestContext(ownerId));
  expect(organizationRouter._def.procedures).not.toHaveProperty('deleteTeam');
  const { id: teamId } = await caller.createTeam({ orgId, name: 'Engineering' });
  const destinationTeamId = (await model.getDefaultTeam(orgId))!.id;
  await expect(caller.archiveTeam({ orgId, teamId, destinationTeamId: '' })).rejects.toMatchObject({
    code: 'BAD_REQUEST',
  });
  expect(await caller.listTeams({ orgId })).toHaveLength(2);
  h.archive = false;
  h.workspace = false;
  await expect(caller.archiveTeam({ orgId, teamId, destinationTeamId })).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  expect((await caller.listTeams({ orgId })).every((t) => !t.canArchive)).toBe(true);
  h.archive = true;
  expect(await caller.archiveTeam({ orgId, teamId, destinationTeamId })).toMatchObject({
    id: teamId,
    archivedIntoTeamId: destinationTeamId,
  });
  expect(await caller.listTeams({ orgId })).toHaveLength(1);
});

it('scopes personal quota to the active actor, excluding future prepayments and authoritative holds', async () => {
  const model = new OrganizationModel(testDB);
  const { id: orgId } = await model.createOrganization({ name: 'Org A', ownerUserId: ownerId });
  const userId = 'self-member';
  await seedUsers(testDB, [{ id: userId, email: 'self@example.org' }]);
  const member = await model.assignManager({ orgId, userId, role: 'member' });
  await testDB.insert(memberBudgets).values({
    orgId,
    orgMemberId: member.id,
    periodAmountMicroUsd: 0,
    reservedMicroUsd: 500,
    pendingPeriodAmountMicroUsd: 100,
    settledUsageMicroUsd: 100,
    heldMicroUsd: 100,
  });
  const owner = organizationRouter.createCaller(createTestContext(ownerId));
  const self = organizationRouter.createCaller(createTestContext(userId));
  expect(await owner.getMyQuota({ orgId })).toMatchObject({ remainingPi: '0', status: null });
  const forgedInput = { orgMemberId: member.id, orgId };
  await expect(owner.getMyQuota(forgedInput)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  await expect(self.getMyQuota({ orgId: 'other' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(await self.getMyQuota({ orgId })).toMatchObject({
    estimated: true,
    percent: 75,
    remainingMicroUsd: '300',
    remainingPi: '6000',
  });
  h.authoritative = true;
  const data = await self.getMyQuota({ orgId });
  expect(data).toMatchObject({
    estimated: false,
    percent: 50,
    remainingMicroUsd: '200',
    remainingPi: '4000',
  });
  expect(Object.keys(data).sort()).toEqual([
    'estimated',
    'orgName',
    'percent',
    'remainingMicroUsd',
    'remainingPi',
    'renewal',
    'status',
    'teamName',
    'updatedAt',
  ]);
  await model.setOrganizationStatus(orgId, 'suspended');
  await expect(self.getMyQuota({ orgId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await model.setOrganizationStatus(orgId, 'active');
  await model.removeMember({ orgId, memberId: member.id });
  await expect(self.getMyQuota({ orgId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

it('scopes the organization picker and enforces delegated removal from a fresh assignment', async () => {
  const model = new OrganizationModel(testDB);
  const { id: orgId } = await model.createOrganization({ ownerUserId: ownerId, name: 'Roles' });
  await seedUsers(
    testDB,
    ['lead', 'member', 'stranger'].map((id) => ({ id, email: id + '@example.com' })),
  );
  const lead = await model.assignManager({ orgId, role: 'member', userId: 'lead' });
  const target = await model.assignManager({ orgId, role: 'member', userId: 'member' });
  const teamId = (await model.getDefaultTeam(orgId))!.id;
  const as = (id: string) => organizationRouter.createCaller(createTestContext(id));
  const owner = as(ownerId);
  const reviewer = as('lead');
  expect(await reviewer.workspace({ orgId })).toBeNull();
  const [mine] = await reviewer.getMine();
  expect(mine).not.toHaveProperty('walletBalanceMicroUsd');
  expect(mine).not.toHaveProperty('alertSettings');
  h.workspace = true;
  const removal = {
    orgId,
    memberId: target.id,
    generation: target.membershipGeneration,
    confirm: true,
  } as const;
  await expect(reviewer.removeWorkspaceMember(removal)).rejects.toThrow();
  await expect(as('stranger').workspace({ orgId })).rejects.toThrow();
  const assignment = { orgId, teamId, memberId: lead.id, generation: lead.membershipGeneration };
  await owner.setTeamAdmin({ ...assignment, enabled: true });
  expect((await reviewer.workspace({ orgId }))?.wallet).toBeNull();
  await expect(reviewer.removeWorkspaceMember({ ...removal, memberId: lead.id })).rejects.toThrow();
  await owner.setTeamAdmin({ ...assignment, enabled: false });
  await expect(reviewer.removeWorkspaceMember(removal)).rejects.toThrow();
  await owner.setTeamAdmin({ ...assignment, enabled: true });
  expect((await reviewer.removeWorkspaceMember(removal)).status).toBe('left');
  expect(await testDB.select().from(aicoKeyOutbox)).toHaveLength(0);
});

it('does not lower invite identity requirements on a feature rollback', async () => {
  const model = new OrganizationModel(testDB);
  const { id: orgId } = await model.createOrganization({ ownerUserId: ownerId, name: 'Verify' });
  const email = 'unverified@example.com';
  await testDB.insert(users).values({ id: 'unverified', email, emailVerified: false });
  h.workspace = true;
  const invite = await model.createInvite({
    orgId,
    role: 'admin',
    invitedByUserId: ownerId,
    identifierType: 'email',
    identifierValue: email,
  });
  const caller = organizationRouter.createCaller(createTestContext('unverified'));
  h.workspace = false;
  await expect(caller.acceptInvite({ token: invite.token })).rejects.toThrow(
    'INVITE_IDENTIFIER_MISMATCH',
  );
  expect((await model.getInviteByToken(invite.token))?.status).toBe('pending');
  await testDB.update(users).set({ emailVerified: true }).where(eq(users.id, 'unverified'));
  expect((await caller.acceptInvite({ token: invite.token })).member.role).toBe('admin');
});

it('keeps workspace access and assistant runs independent of financial mutations', async () => {
  h.workspace = true;
  h.authoritative = true;
  h.assistants = true;
  const model = new OrganizationModel(testDB);
  const { id: orgId } = await model.createOrganization({ ownerUserId: ownerId, name: 'Rollout' });
  const owner = organizationRouter.createCaller(createTestContext(ownerId));
  const edit = { orgId, memberIds: ['target'], amount: 100, period: 'weekly' as const };
  const uuid = '450970f0-01cb-41b2-9709-9c684b8ea80e';
  expect(await owner.workspace({ orgId })).toMatchObject({
    fundingEnabled: false,
    assistantsEnabled: true,
  });
  const disabled = { code: 'FORBIDDEN', message: 'FUNDING_DISABLED' };
  await expect(owner.requestQuota({ orgId })).rejects.toMatchObject(disabled);
  await expect(
    owner.decideQuota({ orgId, requestId: uuid, decision: 'approve' }),
  ).rejects.toMatchObject(disabled);
  await expect(owner.previewWorkspaceEdit(edit)).rejects.toMatchObject(disabled);
  await expect(owner.applyWorkspaceEdit({ ...edit, preview: uuid })).rejects.toMatchObject(
    disabled,
  );
  h.financialMutations = true;
  h.paused = true;
  expect(await owner.workspace({ orgId })).toMatchObject({
    fundingEnabled: false,
    assistantsEnabled: false,
  });
  await expect(owner.requestQuota({ orgId })).rejects.toMatchObject({
    code: 'PRECONDITION_FAILED',
  });
  h.paused = false;
  h.authoritative = false;
  expect((await owner.workspace({ orgId }))?.fundingEnabled).toBe(false);
  await expect(owner.requestQuota({ orgId })).rejects.toMatchObject({
    code: 'PRECONDITION_FAILED',
  });
  h.authoritative = true;
  expect((await owner.workspace({ orgId }))?.fundingEnabled).toBe(true);
  await owner.requestQuota({ orgId });
  expect((await owner.workspace({ orgId }))?.requests).toHaveLength(1);
});

it('blocks funded invite writes on rollback without consuming the promise or blocking plain invites', async () => {
  h.workspace = true;
  h.authoritative = true;
  const model = new OrganizationModel(testDB);
  const { id: orgId } = await model.createOrganization({ ownerUserId: ownerId, name: 'Invites' });
  const owner = organizationRouter.createCaller(createTestContext(ownerId));
  const email = 'promised@example.org';
  await testDB.insert(users).values([
    { id: 'promised', email, emailVerified: true },
    { id: 'plain', email: 'plain@example.org', emailVerified: true },
  ]);
  const invite = {
    orgId,
    email,
    role: 'member',
    promisedPeriod: 'monthly',
    promisedAmountMicroUsd: 300,
  } as const;
  await expect(owner.inviteMember(invite)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  const plain = await owner.inviteMember({ orgId, email: 'plain@example.org', role: 'member' });
  const recipient = organizationRouter.createCaller(createTestContext('plain'));
  const plainToken = { token: plain.inviteUrl.split('/invite/').at(-1)! };
  expect((await recipient.getInvitePreview(plainToken)).fundingPaused).toBe(false);
  expect((await recipient.acceptInvite(plainToken)).orgId).toBe(orgId);
  h.financialMutations = true;
  const issued = await owner.inviteMember(invite);
  const input = { token: issued.inviteUrl.split('/invite/').at(-1)! };
  const promised = organizationRouter.createCaller(createTestContext('promised'));
  expect((await promised.getInvitePreview(input)).fundingPaused).toBe(false);
  h.financialMutations = false;
  expect(await promised.getInvitePreview(input)).toMatchObject({
    fundingPaused: true,
    promisedAmountMicroUsd: 300,
    promisedPeriod: 'monthly',
  });
  await expect(promised.acceptInvite(input)).rejects.toThrow('INVITE_DISABLED');
  expect((await model.getInviteByToken(input.token))?.status).toBe('pending');
  expect((await model.listMembers(orgId)).some((row) => row.userId === 'promised')).toBe(false);
  h.financialMutations = true;
  h.paused = true;
  await expect(promised.acceptInvite(input)).rejects.toThrow('INVITE_DISABLED');
  h.paused = false;
  await model.addManualCredit({
    amountMicroUsd: usd(5),
    amountToman: 250_000,
    createdByUserId: ownerId,
    description: 'fund invite',
    fxRateTomanPerUsd: 50_000,
    orgId,
    type: 'topup',
  });
  expect((await promised.acceptInvite(input)).funding).toBe('funded');
  expect((await model.getById(orgId))?.walletBalanceMicroUsd).toBe(usd(5) - 300);
});

it('allows org admins to appoint and demote other org admins while protecting owner and self (§3.1)', async () => {
  h.workspace = true;
  const model = new OrganizationModel(testDB);
  const { id: orgId } = await model.createOrganization({ ownerUserId: ownerId, name: 'Roles' });
  const defaultTeam = (await model.getDefaultTeam(orgId))!;
  await seedUsers(testDB, [
    { id: 'org-admin-1', email: 'org-admin-1@example.org' },
    { id: 'team-lead-1', email: 'team-lead-1@example.org' },
  ]);
  const orgAdmin = await model.assignManager({ userId: 'org-admin-1', orgId, role: 'admin' });
  const teamLead = await model.assignManager({ userId: 'team-lead-1', orgId, role: 'member' });
  const ownerRow = (await model.listMembers(orgId)).find((m) => m.userId === ownerId)!;

  const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
  const adminCaller = organizationRouter.createCaller(createTestContext('org-admin-1'));
  const teamLeadCaller = organizationRouter.createCaller(createTestContext('team-lead-1'));

  await ownerCaller.setTeamAdmin({
    orgId,
    teamId: defaultTeam.id,
    memberId: teamLead.id,
    generation: teamLead.membershipGeneration,
    enabled: true,
  });

  // Team admin cannot appoint org admins
  await expect(
    teamLeadCaller.setWorkspaceRole({
      orgId,
      memberId: orgAdmin.id,
      generation: orgAdmin.membershipGeneration,
      role: 'member',
      confirm: true,
    }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });

  // Org admin cannot demote owner or self
  await expect(
    adminCaller.setWorkspaceRole({
      orgId,
      memberId: ownerRow.id,
      generation: ownerRow.membershipGeneration,
      role: 'member',
      confirm: true,
    }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    adminCaller.setWorkspaceRole({
      orgId,
      memberId: orgAdmin.id,
      generation: orgAdmin.membershipGeneration,
      role: 'member',
      confirm: true,
    }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });

  // Org admin promotes team lead to org admin (clears redundant team-admin assignment)
  await adminCaller.setWorkspaceRole({
    orgId,
    memberId: teamLead.id,
    generation: teamLead.membershipGeneration,
    role: 'admin',
    confirm: true,
  });
  const afterPromote = await adminCaller.workspace({ orgId });
  expect(afterPromote?.members.find((m) => m.id === teamLead.id)?.role).toBe('admin');
  expect(afterPromote?.teams.find((t) => t.id === defaultTeam.id)?.adminIds).not.toContain(
    teamLead.id,
  );

  // Org admin demotes the other org admin back to member
  await adminCaller.setWorkspaceRole({
    orgId,
    memberId: teamLead.id,
    generation: teamLead.membershipGeneration,
    role: 'member',
    confirm: true,
  });
  const afterDemote = await adminCaller.workspace({ orgId });
  expect(afterDemote?.members.find((m) => m.id === teamLead.id)?.role).toBe('member');
});

it('builds manager proposals from real organization schemas without delegating confirmation', async () => {
  const { actionCatalog, availableActions } =
    await import('@/server/services/aico/org/managerChat');
  const access = {
    orgId: 'org',
    actor: { role: 'owner', manager: true },
    organizationWide: true,
  } as Parameters<typeof actionCatalog>[0];
  const catalog = actionCatalog(access, organizationRouter._def.procedures);
  expect(Object.keys(catalog.schemas)).toEqual(availableActions(access));
  expect(catalog.parse('deleteOrganization', {}).input).toEqual({ orgId: 'org' });
  expect(catalog.parse('createTeam', { name: 'Blue', orgId: 'forged' }).input).toEqual({
    orgId: 'org',
    name: 'Blue',
  });
  expect(() =>
    catalog.parse('applyWorkspaceEdit', { memberIds: ['m'], preview: 'forged' }),
  ).toThrow();
  expect(() => catalog.parse('decideQuota', { confirmSelf: true })).toThrow();
});

it.each([false, true])(
  'keeps legacy questions and tools off organization billing (chat=%s)',
  async (enabled) => {
    h.assistants = h.authoritative = h.workspace = true;
    h.managerChat = enabled;
    const manager = await import('@/server/services/aico/org/managerChat');
    const chat = vi.spyOn(manager, 'managedChat').mockResolvedValue('Hello');
    try {
      const { id: orgId } = await new OrganizationModel(testDB).createOrganization({
        name: 'Managed chat',
        ownerUserId: ownerId,
      });
      const caller = organizationRouter.createCaller(createTestContext(ownerId));
      const query = { orgId, from: '2026-12-01', to: '2026-12-02' };
      expect(await caller.workspace({ orgId })).toMatchObject({
        aiManagerEnabled: true,
        aiManagerChatEnabled: enabled,
      });
      await expect(caller.askOrgManager({ query, tool: 'summary' })).resolves.toMatchObject({
        tool: 'summary',
      });
      await expect(caller.askOrgManager({ query, question: 'summary' })).resolves.toMatchObject({
        tool: 'summary',
      });
      expect(chat).not.toHaveBeenCalled();
      const result = caller.chatWithOrgManager({ query, question: 'Hello' });
      if (enabled) {
        await expect(result).resolves.toMatchObject({ reply: 'Hello' });
        expect(chat).toHaveBeenCalledOnce();
      } else {
        await expect(result).rejects.toThrow('ORG_REPORT_FORBIDDEN');
        expect(chat).not.toHaveBeenCalled();
      }
    } finally {
      chat.mockRestore();
    }
  },
);
