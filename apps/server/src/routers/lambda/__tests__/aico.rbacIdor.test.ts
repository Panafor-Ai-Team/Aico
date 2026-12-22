/**
 * Aico Phase 2 — RBAC / IDOR matrix + production gates + money wire
 * Maps: AICO-P1-001, AICO-P1-002, AICO-P1-014, AICO-P1-023, AICO-P1-026, AICO-P1-027
 */
// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { LobeChatDatabase } from '@lobechat/database';
import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { aicoBillingRouter } from '../aicoBilling';
import { organizationRouter } from '../organization';
import { platformAdminRouter } from '../platformAdmin';
import { createAdminContext, createTestContext } from './integration/setup';

process.env.KEY_VAULTS_SECRET = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';

let testDB: LobeChatDatabase;
vi.mock('@/database/core/db-adaptor', () => ({
  getServerDB: vi.fn(() => testDB),
}));

vi.mock('@/server/services/email', () => ({
  EmailService: class {
    sendMail = vi.fn().mockResolvedValue(undefined);
  },
}));

vi.mock('@/server/services/sms', () => ({
  SmsService: class {
    sendSms = vi.fn().mockResolvedValue(undefined);
  },
}));

const {
  disableAllOrgMemberKeysMock,
  disableAllUserMemberKeysMock,
  ensureAllOrgMemberKeysMock,
  ensureAllUserMemberKeysMock,
  disableUserKeyMock,
  ensureMemberKeyMock,
  ensureUserKeyMock,
  getUserRemainingMock,
  reclaimMemberKeyMock,
  shrinkUserKeyMock,
  syncMemberCycleUsageMock,
} = vi.hoisted(() => ({
  disableAllOrgMemberKeysMock: vi.fn().mockResolvedValue([]),
  disableAllUserMemberKeysMock: vi.fn().mockResolvedValue({ queued: 0 }),
  ensureAllOrgMemberKeysMock: vi.fn().mockResolvedValue({ queued: 0, synced: 0 }),
  ensureAllUserMemberKeysMock: vi.fn().mockResolvedValue({ queued: 0, synced: 0 }),
  disableUserKeyMock: vi.fn().mockResolvedValue(null),
  ensureMemberKeyMock: vi.fn().mockResolvedValue({ created: false, keyId: null }),
  ensureUserKeyMock: vi.fn().mockResolvedValue({ created: false, keyId: null }),
  getUserRemainingMock: vi
    .fn()
    .mockResolvedValue({ remainingMicroUsd: 0, usageKnown: true, usageMicroUsd: 0 }),
  reclaimMemberKeyMock: vi.fn().mockResolvedValue(null),
  shrinkUserKeyMock: vi.fn().mockResolvedValue({ keyId: null, status: 'resized' }),
  syncMemberCycleUsageMock: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/server/services/openrouter/keyService', () => ({
  AicoOpenRouterKeyService: class {
    ensureUserKey = ensureUserKeyMock;
    ensureMemberKey = ensureMemberKeyMock;
    disableUserKey = disableUserKeyMock;
    disableMemberKey = vi.fn().mockResolvedValue(null);
    disableAllOrgMemberKeys = disableAllOrgMemberKeysMock;
    ensureAllOrgMemberKeys = ensureAllOrgMemberKeysMock;
    disableAllUserMemberKeys = disableAllUserMemberKeysMock;
    ensureAllUserMemberKeys = ensureAllUserMemberKeysMock;
    getUserRemaining = getUserRemainingMock;
    reclaimMemberKey = reclaimMemberKeyMock;
    shrinkUserKey = shrinkUserKeyMock;
    syncMemberCycleUsage = syncMemberCycleUsageMock;
    syncMemberUsage = syncMemberCycleUsageMock;
  },
}));

const ownerId = 'p2-rbac-owner';
const ownerBId = 'p2-rbac-owner-b';
const memberId = 'p2-rbac-member';
const strangerId = 'p2-rbac-stranger';
const platformId = 'p2-rbac-platform';
const operatorId = 'p2-rbac-operator';

const cleanup = async () => {
  const {
    aicoSecurityAuditLogs,
    memberBudgets,
    organizationInvites,
    organizationMembers,
    organizations,
    organizationTeamMembers,
    organizationTeams,
    platformAdmins,
    platformAdminSessions,
    platformAdminUsers,
    aicoKeyOutbox,
    platformTrialConfig,
    trialAbuseBlocklist,
    usageLogs,
    userTrials,
    userWallets,
    walletTransactions,
  } = await import('@/database/schemas/aicoOrganization');
  const { users } = await import('@/database/schemas');
  await testDB.delete(aicoKeyOutbox);
  await testDB.delete(usageLogs);
  await testDB.delete(trialAbuseBlocklist);
  await testDB.delete(userTrials);
  await testDB.delete(platformTrialConfig);
  await testDB.delete(aicoSecurityAuditLogs);
  await testDB.delete(walletTransactions);
  await testDB.delete(platformAdminSessions);
  await testDB.delete(platformAdminUsers);
  await testDB.delete(memberBudgets);
  await testDB.delete(organizationTeamMembers);
  await testDB.delete(organizationTeams);
  await testDB.delete(organizationInvites);
  await testDB.delete(organizationMembers);
  await testDB.delete(organizations);
  await testDB.delete(userWallets);
  await testDB.delete(platformAdmins);
  await testDB.delete(users);
};

beforeEach(async () => {
  disableAllOrgMemberKeysMock.mockClear();
  ensureAllOrgMemberKeysMock.mockClear();
  disableAllUserMemberKeysMock.mockClear();
  ensureAllUserMemberKeysMock.mockClear();
  disableUserKeyMock.mockClear();
  ensureUserKeyMock.mockClear();
  reclaimMemberKeyMock.mockClear();
  reclaimMemberKeyMock.mockResolvedValue(null);
  testDB = await getTestDB();
  await cleanup();
  const { users } = await import('@/database/schemas');
  await testDB.insert(users).values([
    {
      email: 'owner@rbac.test',
      id: ownerId,
      phone: '+989120000001',
      phoneNumberVerified: true,
    },
    {
      email: 'owner-b@rbac.test',
      id: ownerBId,
      phone: '+989120000002',
      phoneNumberVerified: true,
    },
    { email: 'member@rbac.test', emailVerified: true, id: memberId },
    { email: 'stranger@rbac.test', id: strangerId },
    { email: 'platform@rbac.test', id: platformId },
  ]);
  const { OrganizationModel } = await import('@/database/models/organization');
  const orgModel = new OrganizationModel(testDB);
  await orgModel.addPlatformAdmin(platformId);
  const { platformAdminUsers } = await import('@/database/schemas/aicoOrganization');
  await testDB.insert(platformAdminUsers).values({
    email: 'operator@rbac.test',
    id: operatorId,
    passwordHash: 'unusable:test',
  });
}, 60_000);

afterEach(async () => {
  await cleanup();
});

describe('Aico RBAC / IDOR matrix (Phase 2)', () => {
  it('AICO-P1-001: mockTopup procedure is removed (platform-admin manual credit only)', () => {
    const src = readFileSync(path.join(__dirname, '../aicoBilling.ts'), 'utf8');
    expect(src).not.toMatch(/\bmockTopup\b/);
  });

  it('AICO-P1-002: mockOrgTopup procedure is removed (platform-admin manual credit only)', () => {
    const src = readFileSync(path.join(__dirname, '../organization.ts'), 'utf8');
    expect(src).not.toMatch(/\bmockOrgTopup\b/);
  });

  it('member cannot listMembers / getOrgWallet / allocate (IDOR deny)', async () => {
    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const created = await ownerCaller.create({ name: 'Member Deny Org' });
    const invite = await ownerCaller.inviteMember({
      identifierType: 'email',
      identifierValue: 'member@rbac.test',
      orgId: created.id,
      role: 'member',
    });
    const memberCaller = organizationRouter.createCaller(createTestContext(memberId));
    const token = invite.inviteUrl.split('/invite/').at(-1)!;
    await memberCaller.acceptInvite({ token });

    await expect(memberCaller.listMembers({ orgId: created.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(memberCaller.getOrgWallet({ orgId: created.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      memberCaller.getTransactionHistory({
        from: '2026-01-01',
        orgId: created.id,
        to: '2026-01-31',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      memberCaller.getOrgUsageChart({ from: '2026-01-01', orgId: created.id, to: '2026-01-31' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      memberCaller.allocateMemberCredit({
        amountUsd: '1.000000',
        orgId: created.id,
        orgMemberId: 'x',
        period: 'daily',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('stranger cannot access another org by substituting orgId (IDOR)', async () => {
    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const created = await ownerCaller.create({ name: 'IDOR Org' });
    const strangerCaller = organizationRouter.createCaller(createTestContext(strangerId));

    await expect(strangerCaller.listMembers({ orgId: created.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(strangerCaller.getOrgWallet({ orgId: created.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      strangerCaller.getTransactionHistory({
        from: '2026-01-01',
        orgId: created.id,
        to: '2026-01-31',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      strangerCaller.getMemberUsageChart({
        from: '2026-01-01',
        orgId: created.id,
        orgMemberId: 'x',
        to: '2026-01-31',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('org manager can load transaction history and usage charts for a date range', async () => {
    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const created = await ownerCaller.create({ name: 'Analytics Org' });
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
    await platformCaller.addManualCredit({
      amountToman: 25_000,
      description: 'analytics seed',
      idempotencyKey: 'rbac-analytics-seed',
      orgId: created.id,
    });

    const today = new Date().toISOString().slice(0, 10);
    const history = await ownerCaller.getTransactionHistory({
      from: today,
      orgId: created.id,
      to: today,
    });
    expect(history.length).toBeGreaterThan(0);
    expect(typeof history[0]?.amountToman).toBe('string');
    expect(typeof history[0]?.amountUsd).toBe('string');

    const orgChart = await ownerCaller.getOrgUsageChart({
      from: today,
      orgId: created.id,
      to: today,
    });
    expect(orgChart).toHaveLength(1);
    expect(orgChart[0]?.date).toBe(today);
    expect(typeof orgChart[0]?.costUsd).toBe('string');

    const members = await ownerCaller.listMembers({ orgId: created.id });
    const ownerMember = members.members.find((m) => m.userId === ownerId)!;
    expect(ownerMember.email).toBe('owner@rbac.test');
    expect(ownerMember.username).toBeNull();
    const memberChart = await ownerCaller.getMemberUsageChart({
      from: today,
      orgId: created.id,
      orgMemberId: ownerMember.id,
      to: today,
    });
    expect(memberChart).toHaveLength(1);
  });

  it('TENANT-001/002: Org A manager cannot read or revoke Org B member budget by orgMemberId swap', async () => {
    const ownerA = organizationRouter.createCaller(createTestContext(ownerId));
    const ownerB = organizationRouter.createCaller(createTestContext(ownerBId));

    const orgA = await ownerA.create({ name: 'Tenant Org A' });
    const orgB = await ownerB.create({ name: 'Tenant Org B' });

    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
    await platformCaller.addManualCredit({
      amountToman: 1_000_000,
      description: 'tenant isolation seed',
      idempotencyKey: 'rbac-tenant-isolation-seed',
      orgId: orgB.id,
    });

    const invite = await ownerB.inviteMember({
      identifierType: 'email',
      identifierValue: 'member@rbac.test',
      orgId: orgB.id,
      role: 'member',
    });
    const memberCaller = organizationRouter.createCaller(createTestContext(memberId));
    const token = invite.inviteUrl.split('/invite/').at(-1)!;
    await memberCaller.acceptInvite({ token });

    const membersB = await ownerB.listMembers({ orgId: orgB.id });
    const orgBMember = membersB.members.find((m) => m.userId === memberId);
    expect(orgBMember).toBeTruthy();

    await ownerB.allocateMemberCredit({
      amountUsd: '1.000000',
      orgId: orgB.id,
      orgMemberId: orgBMember!.id,
      period: 'daily',
    });

    // Same-org read still works for Org B owner.
    const ownBudget = await ownerB.getMemberBudget({
      orgId: orgB.id,
      orgMemberId: orgBMember!.id,
    });
    expect(ownBudget).toBeTruthy();
    expect(ownBudget!.periodAmountUsd).toBe('1.000000');

    // Cross-tenant read: Org A manager + Org B orgMemberId must not disclose budget.
    const leaked = await ownerA.getMemberBudget({
      orgId: orgA.id,
      orgMemberId: orgBMember!.id,
    });
    expect(leaked).toBeNull();

    // Cross-tenant write: must fail before OpenRouter reclaim is attempted.
    reclaimMemberKeyMock.mockClear();
    reclaimMemberKeyMock.mockResolvedValue({ remainingMicroUsd: 500_000, usageMicroUsd: 0 });

    await expect(
      ownerA.revokeMemberBudget({ orgId: orgA.id, orgMemberId: orgBMember!.id }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'Member not found' });
    expect(reclaimMemberKeyMock).not.toHaveBeenCalled();
  });

  it('non-platform user cannot call platformAdmin mutations', async () => {
    const caller = platformAdminRouter.createCaller(createTestContext(strangerId));
    await expect(caller.listOrganizations({})).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(caller.suspendOrganization({ orgId: 'any' })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(
      caller.addManualCredit({
        amountToman: 1000,
        description: 'unauthorized',
        idempotencyKey: 'rbac-unauthorized-org',
        orgId: 'any',
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(
      caller.addManualUserCredit({
        amountToman: 1000,
        description: 'unauthorized',
        email: 'stranger@rbac.test',
        idempotencyKey: 'rbac-unauthorized-user',
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(caller.listUserWallets()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('refuses a manual credit that does not say why', async () => {
    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const org = await ownerCaller.create({ name: 'Reasonless Org' });
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));

    // Missing, empty and blank reasons: the books check flags every such credit.
    for (const [i, description] of [undefined, '', '   '].entries()) {
      await expect(
        platformCaller.addManualCredit({
          amountToman: 10_000,
          description: description as string,
          idempotencyKey: `no-reason-org-${i}`,
          orgId: org.id,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(
        platformCaller.addManualUserCredit({
          amountToman: 10_000,
          description: description as string,
          idempotencyKey: `no-reason-user-${i}`,
          userId: strangerId,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    }

    const { walletTransactions } = await import('@/database/schemas/aicoOrganization');
    expect(await testDB.select().from(walletTransactions)).toEqual([]);
  });

  it('QA M01: refuses a manual user credit whose identifiers name different users', async () => {
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));

    // userId of the stranger + email of the member: previously userId silently
    // won and the money landed in the wrong wallet.
    await expect(
      platformCaller.addManualUserCredit({
        amountToman: 10_000,
        description: 'conflicting target',
        email: 'member@rbac.test',
        idempotencyKey: 'qa-m01-conflict',
        userId: strangerId,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    const { walletTransactions } = await import('@/database/schemas/aicoOrganization');
    const txRows = await testDB
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.gatewayRefId, 'qa-m01-conflict'));
    expect(txRows).toEqual([]);

    // A stale userId plus a mistyped (unresolvable) email must not silently
    // credit the stale user either.
    await expect(
      platformCaller.addManualUserCredit({
        amountToman: 10_000,
        description: 'stale id, unknown email',
        email: 'nobody@rbac.test',
        idempotencyKey: 'qa-m01-stale',
        userId: strangerId,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // Identifiers that agree on the same user are still accepted.
    const ok = await platformCaller.addManualUserCredit({
      amountToman: 10_000,
      description: 'agreeing target',
      email: 'member@rbac.test',
      idempotencyKey: 'qa-m01-agree',
      userId: memberId,
    });
    expect(ok.userId).toBe(memberId);
  });

  describe('FIN-013 a committed credit is never reported as a failure', () => {
    it('reports success and queues a key retry when the OpenRouter push fails', async () => {
      ensureUserKeyMock.mockRejectedValueOnce(new Error('OpenRouter Management API 503'));
      const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));

      // Before the fix this threw BAD_REQUEST over a wallet that had already
      // been credited, which is what made an admin retry into a double credit.
      const result = await platformCaller.addManualUserCredit({
        amountToman: 30_000,
        description: 'key push fails',
        idempotencyKey: 'fin013-key-push-fails',
        userId: strangerId,
      });

      expect(result.userId).toBe(strangerId);
      expect(Number(result.wallet.balanceToman)).toBe(30_000);

      const { aicoKeyOutbox } = await import('@/database/schemas/aicoOrganization');
      const queued = await testDB.select().from(aicoKeyOutbox);
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({
        action: 'sync_user_key',
        status: 'pending',
        userId: strangerId,
      });
    });

    it('N7: a credit whose key could not be verified queues a key retry too', async () => {
      ensureUserKeyMock.mockResolvedValueOnce({ created: false, keyId: 'k1', unverified: true });
      const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));

      await platformCaller.addManualUserCredit({
        amountToman: 30_000,
        description: 'key unverified',
        idempotencyKey: 'n7-key-unverified',
        userId: strangerId,
      });

      const { aicoKeyOutbox } = await import('@/database/schemas/aicoOrganization');
      const queued = await testDB.select().from(aicoKeyOutbox);
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({ action: 'sync_user_key', userId: strangerId });
    });

    it('W2 gap: a debit whose shrink was not verified queues a shrink retry', async () => {
      const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
      await platformCaller.addManualUserCredit({
        amountToman: 30_000,
        description: 'fund before debit',
        idempotencyKey: 'w2gap-fund',
        userId: strangerId,
      });
      const { aicoKeyOutbox } = await import('@/database/schemas/aicoOrganization');
      await testDB.delete(aicoKeyOutbox);
      shrinkUserKeyMock.mockResolvedValueOnce({ keyId: 'k1', status: 'kept', unverified: true });

      await platformCaller.addManualUserDebit({
        amountUsd: '0.01',
        description: 'take back',
        idempotencyKey: 'w2gap-debit',
        userId: strangerId,
      });

      const queued = await testDB.select().from(aicoKeyOutbox);
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({ action: 'shrink_user_key', userId: strangerId });
    });

    it('C2: a debit is checked against usage refreshed from the key, not the last sync', async () => {
      const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
      await platformCaller.addManualUserCredit({
        amountToman: 30_000,
        description: 'fund before debit',
        idempotencyKey: 'c2-fund-before-debit',
        userId: strangerId,
      });
      const { userWallets } = await import('@/database/schemas/aicoOrganization');
      const [funded] = await testDB
        .select()
        .from(userWallets)
        .where(eq(userWallets.userId, strangerId));
      // The key has really spent everything, though the persisted figure is stale.
      getUserRemainingMock.mockImplementationOnce(async (_id: string, options?: unknown) => {
        if ((options as { persist?: boolean } | undefined)?.persist) {
          await testDB
            .update(userWallets)
            .set({ settledUsageMicroUsd: Number(funded.balanceMicroUsd) })
            .where(eq(userWallets.userId, strangerId));
        }
        return { remainingMicroUsd: 0, usageKnown: true, usageMicroUsd: 0 };
      });

      await expect(
        platformCaller.addManualUserDebit({
          amountUsd: '0.01',
          description: 'take back',
          idempotencyKey: 'c2-debit-stale-usage',
          userId: strangerId,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'DEBIT_EXCEEDS_AVAILABLE' });
    });

    it('W2: a debit whose key shrink fails queues a shrink retry, not a raise', async () => {
      const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
      await platformCaller.addManualUserCredit({
        amountToman: 30_000,
        description: 'fund before debit',
        idempotencyKey: 'w2-fund-before-debit',
        userId: strangerId,
      });
      const { aicoKeyOutbox } = await import('@/database/schemas/aicoOrganization');
      await testDB.delete(aicoKeyOutbox);
      shrinkUserKeyMock.mockRejectedValueOnce(new Error('CheapVibeCode API 503'));

      await platformCaller.addManualUserDebit({
        amountUsd: '0.01',
        description: 'take back',
        idempotencyKey: 'w2-debit-shrink-fails',
        userId: strangerId,
      });

      const queued = await testDB.select().from(aicoKeyOutbox);
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({
        action: 'shrink_user_key',
        status: 'pending',
        userId: strangerId,
      });
    });

    it('credits once when the admin retries with the same key', async () => {
      const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
      const args = {
        amountToman: 30_000,
        description: 'retried credit',
        idempotencyKey: 'fin013-router-retry',
        userId: strangerId,
      };

      const first = await platformCaller.addManualUserCredit(args);
      const second = await platformCaller.addManualUserCredit(args);

      expect(second.transaction.id).toBe(first.transaction.id);
      expect(Number(second.wallet.balanceToman)).toBe(30_000);

      const wallets = await platformCaller.listUserWallets();
      expect(Number(wallets.find((w) => w.userId === strangerId)?.balanceToman)).toBe(30_000);
    });

    it('credits an org wallet once when the admin retries with the same key', async () => {
      const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
      const org = await ownerCaller.create({ name: 'FIN-013 Org' });
      const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
      const args = {
        amountToman: 40_000,
        description: 'retried org credit',
        idempotencyKey: 'fin013-org-retry',
        orgId: org.id,
      };

      const first = await platformCaller.addManualCredit(args);
      const second = await platformCaller.addManualCredit(args);

      expect(second.transaction.id).toBe(first.transaction.id);
      expect(Number(second.organization.walletBalanceMicroUsd)).toBe(
        Number(first.organization.walletBalanceMicroUsd),
      );
    });
  });

  it('platform admin can manually credit a B2C user wallet by email', async () => {
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
    const result = await platformCaller.addManualUserCredit({
      amountToman: 50_000,
      description: 'Support credit',
      email: 'stranger@rbac.test',
      idempotencyKey: 'rbac-support-credit',
    });
    expect(result.userId).toBe(strangerId);
    expect(result.transaction.type).toBe('manual_credit');
    expect(Number(result.wallet.balanceToman)).toBe(50_000);
    expect(Number(result.wallet.balanceMicroUsd)).toBeGreaterThan(0);

    const wallets = await platformCaller.listUserWallets();
    const wallet = wallets.find((w) => w.userId === strangerId);
    expect(wallet).toBeTruthy();
    expect(Number(wallet!.balanceToman)).toBe(50_000);
  });

  it('reactivateUser re-enables the managed OpenRouter key', async () => {
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));

    await platformCaller.deactivateUser({ reason: 'abuse', userId: strangerId });
    expect(disableUserKeyMock).toHaveBeenCalledWith(strangerId);

    ensureUserKeyMock.mockClear();
    await platformCaller.reactivateUser({ userId: strangerId });
    expect(ensureUserKeyMock).toHaveBeenCalledWith(strangerId);
    const { aicoSecurityAuditLogs } = await import('@/database/schemas/aicoOrganization');
    const events = await testDB.select().from(aicoSecurityAuditLogs);
    for (const action of ['platform.user.ban_set', 'platform.user.ban_cleared']) {
      expect(events).toContainEqual(
        expect.objectContaining({
          action,
          actorAdminId: operatorId,
          targetId: strangerId,
          targetType: 'user',
        }),
      );
    }
  });

  it("deactivateUser freezes the user's org keys and reactivateUser restores them", async () => {
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
    await platformCaller.deactivateUser({ reason: 'abuse', userId: strangerId });
    expect(disableAllUserMemberKeysMock).toHaveBeenCalledWith(strangerId);
    await platformCaller.reactivateUser({ userId: strangerId });
    expect(ensureAllUserMemberKeysMock).toHaveBeenCalledWith(strangerId);
  });

  it('D3: reactivateUser reports success and queues a retry when the key push throws', async () => {
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
    await platformCaller.deactivateUser({ reason: 'abuse', userId: strangerId });
    const { aicoKeyOutbox } = await import('@/database/schemas/aicoOrganization');
    await testDB.delete(aicoKeyOutbox);
    ensureUserKeyMock.mockRejectedValueOnce(new Error('CheapVibeCode API 503'));

    // The restore is already committed; this used to throw over it.
    await expect(platformCaller.reactivateUser({ userId: strangerId })).resolves.toMatchObject({
      ok: true,
    });

    const queued = await testDB.select().from(aicoKeyOutbox);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      action: 'sync_user_key',
      status: 'pending',
      userId: strangerId,
    });
  });

  it('platform admin can suspend; member procedures still reachable on model (enforcement gap covered elsewhere)', async () => {
    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const created = await ownerCaller.create({ name: 'Suspend RBAC' });
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
    const row = await platformCaller.suspendOrganization({ orgId: created.id });
    expect(row.status).toBe('suspended');
    // Suspend must disable every member's OpenRouter key immediately (fail closed).
    expect(disableAllOrgMemberKeysMock).toHaveBeenCalledWith(created.id);
  });

  it('platform admin activating a suspended org re-syncs its member keys', async () => {
    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const created = await ownerCaller.create({ name: 'Reactivate RBAC' });
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
    await platformCaller.suspendOrganization({ orgId: created.id });
    const row = await platformCaller.activateOrganization({ orgId: created.id });
    expect(row.status).toBe('active');
    expect(ensureAllOrgMemberKeysMock).toHaveBeenCalledWith(created.id);
  });

  it('platform admin updateTrialConfig round-trips trialBudgetUsd as decimal string', async () => {
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
    const updated = await platformCaller.updateTrialConfig({ trialBudgetUsd: '2.500000' });
    expect(updated.trialBudgetUsd).toBe('2.500000');
    const fetched = await platformCaller.getTrialConfig();
    expect(fetched.trialBudgetUsd).toBe('2.500000');
  });

  it('platform admin listUserWallets and listOrganizations include publicCode', async () => {
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
    await platformCaller.addManualUserCredit({
      amountToman: 50_000,
      description: 'seed for publicCode',
      idempotencyKey: 'rbac-publiccode-seed',
      userId: strangerId,
    });
    const strangerCaller = aicoBillingRouter.createCaller(createTestContext(strangerId));
    // Public code is assigned lazily on first wallet view.
    await strangerCaller.getMyWallet();

    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const createdOrg = await ownerCaller.create({ name: 'PublicCode Org' });

    const wallets = await platformCaller.listUserWallets();
    const strangerWallet = wallets.find((w: any) => w.userId === strangerId);
    expect(strangerWallet?.publicCode).toMatch(/^USR/);
    expect(strangerWallet?.email).toBe('stranger@rbac.test');
    expect(strangerWallet?.username).toBeNull();

    await platformCaller.addManualCredit({
      amountUsd: '12.500000',
      description: 'seed org balance for listOrganizations',
      idempotencyKey: 'rbac-org-balance-seed',
      orgId: createdOrg.id,
    });

    const orgs = await platformCaller.listOrganizations({});
    expect(orgs.items.every((o: any) => typeof o.publicCode === 'string')).toBe(true);
    const listed = orgs.items.find((o: any) => o.id === createdOrg.id);
    expect(listed?.walletBalanceUsd).toBe('12.500000');
    expect(listed?.walletBalanceMicroUsd).toBe('12500000');
  });

  it('AICO-P1-023: unverified phone cannot create organization', async () => {
    const caller = organizationRouter.createCaller(createTestContext(strangerId));
    // stranger has no verified phone — PRD requires phone verify for managers.
    await expect(caller.create({ name: 'No Phone Org' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('AICO-P1-026: inviteMember returns inviteUrl only; listMembers never leaks token', async () => {
    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const created = await ownerCaller.create({ name: 'Token Leak Org' });
    const invite = await ownerCaller.inviteMember({
      identifierType: 'email',
      identifierValue: 'member@rbac.test',
      orgId: created.id,
    });
    expect(invite.inviteUrl).toContain('/invite/');
    expect((invite as { token?: string }).token).toBeUndefined();

    const listed = await ownerCaller.listMembers({ orgId: created.id });
    expect(listed.invites.length).toBeGreaterThan(0);
    expect(listed.invites.every((i: any) => !('token' in i))).toBe(true);
  });

  it('AICO-92: getInviteLink reveals URL to managers; denies members/strangers; rejects revoked', async () => {
    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const created = await ownerCaller.create({ name: 'Reveal Link Org' });
    const invite = await ownerCaller.inviteMember({
      identifierType: 'email',
      identifierValue: 'reveal@rbac.test',
      orgId: created.id,
    });

    const revealed = await ownerCaller.getInviteLink({
      inviteId: invite.id,
      orgId: created.id,
    });
    expect(revealed.inviteUrl).toBe(invite.inviteUrl);
    expect(revealed.id).toBe(invite.id);
    expect((revealed as { token?: string }).token).toBeUndefined();

    // Accept as member so they become an org member without manager rights.
    const memberInvite = await ownerCaller.inviteMember({
      identifierType: 'email',
      identifierValue: 'member@rbac.test',
      orgId: created.id,
    });
    const memberCaller = organizationRouter.createCaller(createTestContext(memberId));
    await memberCaller.acceptInvite({
      token: memberInvite.inviteUrl.split('/invite/').at(-1)!,
    });
    await expect(
      memberCaller.getInviteLink({ inviteId: invite.id, orgId: created.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const strangerCaller = organizationRouter.createCaller(createTestContext(strangerId));
    await expect(
      strangerCaller.getInviteLink({ inviteId: invite.id, orgId: created.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const revoked = await ownerCaller.revokeInvite({
      inviteId: invite.id,
      orgId: created.id,
    });
    expect((revoked as { token?: string }).token).toBeUndefined();
    await expect(
      ownerCaller.getInviteLink({ inviteId: invite.id, orgId: created.id }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Invite is not pending' });
  });

  it('AICO-P1-018: getMyWallet returns string balances (micro-USD serialization)', async () => {
    const caller = aicoBillingRouter.createCaller(createTestContext(strangerId));
    const wallet = await caller.getMyWallet();
    expect(typeof wallet.balanceUsd).toBe('string');
    expect(typeof wallet.balanceToman).toBe('string');
    expect(typeof wallet.balanceMicroUsd).toBe('string');
  });

  it('getMyBillingSources returns personal and org sources with separate remaining', async () => {
    const { eq } = await import('drizzle-orm');
    const { AicoBillingModel } = await import('@/database/models/aicoBilling');
    const { OrganizationModel } = await import('@/database/models/organization');
    const { userWallets } = await import('@/database/schemas/aicoOrganization');

    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const billingCaller = aicoBillingRouter.createCaller(createTestContext(ownerId));
    const billingModel = new AicoBillingModel(testDB);
    const orgModel = new OrganizationModel(testDB);

    await billingModel.getOrCreateUserWallet(ownerId);
    await testDB
      .update(userWallets)
      .set({
        // $3.00 paid in as 100,000 toman; half of it is still unspent below.
        balanceMicroUsd: 3_000_000,
        balanceToman: 100_000,
        openrouterKeyId: 'pers-key',
      })
      .where(eq(userWallets.userId, ownerId));

    getUserRemainingMock.mockResolvedValue({
      remainingMicroUsd: 1_500_000,
      usageKnown: true,
      usageMicroUsd: 1_500_000,
    });

    const org = await ownerCaller.create({ name: 'Billing Sources Co' });
    await orgModel.addManualCredit({
      amountMicroUsd: 10_000_000,
      amountToman: 500_000,
      createdByUserId: ownerId,
      description: 'test fund',
      fxRateTomanPerUsd: 50_000,
      orgId: org.id,
      type: 'topup',
    });

    const members = await orgModel.listMembers(org.id);
    const me = members.find((m) => m.userId === ownerId);
    expect(me).toBeTruthy();

    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: me!.id,
      period: 'daily',
      periodAmountMicroUsd: 5_000_000,
    });

    const sources = await billingCaller.getMyBillingSources();
    const personalSource = sources.sources[0];
    expect(personalSource?.source).toBe('personal');
    expect(personalSource?.remainingUsd).toBe('1.500000');

    // FIN-016: the toman figure the fa-IR user base reads as "my credit" must
    // come from `remaining`. 100,000 toman bought $3.00 of balance, of which
    // $1.50 is left — so half the toman is left too, not all of it.
    expect(personalSource).toMatchObject({ remainingToman: '50000', usageKnown: true });
    expect(personalSource).not.toMatchObject({ remainingToman: '100000' });

    const orgSource = sources.sources.find(
      (s) => s.source === 'organization' && s.organizationId === org.id,
    );
    expect(orgSource).toBeTruthy();
    expect(orgSource!.remainingUsd).toBe('5.000000');
    expect(orgSource!.remainingUsd).not.toBe(sources.sources[0]?.remainingUsd);

    await billingCaller.setBillingPreference({
      organizationId: org.id,
      source: 'organization',
    });
    const preferred = await billingCaller.getMyBillingSources();
    expect(preferred.preferredBillingSource).toBe('organization');
    expect(preferred.preferredOrganizationId).toBe(org.id);
  });

  it('getMyBillingSources org remaining uses periodAmount not reserved when pending hold exists', async () => {
    const { eq } = await import('drizzle-orm');
    const { OrganizationModel } = await import('@/database/models/organization');
    const { memberBudgets } = await import('@/database/schemas/aicoOrganization');

    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const billingCaller = aicoBillingRouter.createCaller(createTestContext(ownerId));
    const orgModel = new OrganizationModel(testDB);

    const org = await ownerCaller.create({ name: 'Pending Hold Co' });
    await orgModel.addManualCredit({
      amountMicroUsd: 50_000_000,
      amountToman: 500_000,
      createdByUserId: ownerId,
      description: 'fund',
      fxRateTomanPerUsd: 50_000,
      orgId: org.id,
      type: 'topup',
    });

    const members = await orgModel.listMembers(org.id);
    const me = members.find((m) => m.userId === ownerId);
    expect(me).toBeTruthy();

    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: me!.id,
      period: 'daily',
      periodAmountMicroUsd: 10_000_000,
    });

    await testDB
      .update(memberBudgets)
      .set({
        openrouterKeyId: 'ctrl_pending_hold',
        pendingPeriod: 'monthly',
        pendingPeriodAmountMicroUsd: 20_000_000,
        reservedMicroUsd: 30_000_000,
        settledUsageMicroUsd: 2_000_000,
      })
      .where(eq(memberBudgets.orgMemberId, me!.id));

    const sources = await billingCaller.getMyBillingSources();
    const orgSource = sources.sources.find(
      (s) => s.source === 'organization' && s.organizationId === org.id,
    );
    expect(orgSource).toBeTruthy();
    // $10 period cap − $2 settled = $8 (not $30 reserved − $2 = $28)
    expect(orgSource!.remainingUsd).toBe('8.000000');
    expect(orgSource!.hasManagedKey).toBe(true);
  });

  it('getMyBillingSources calls ensureMemberKey when funded but key is missing', async () => {
    ensureMemberKeyMock.mockClear();

    const { OrganizationModel } = await import('@/database/models/organization');
    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const billingCaller = aicoBillingRouter.createCaller(createTestContext(ownerId));
    const orgModel = new OrganizationModel(testDB);

    const org = await ownerCaller.create({ name: 'Lazy Key Repair Co' });
    await orgModel.addManualCredit({
      amountMicroUsd: 10_000_000,
      amountToman: 500_000,
      createdByUserId: ownerId,
      description: 'fund',
      fxRateTomanPerUsd: 50_000,
      orgId: org.id,
      type: 'topup',
    });

    const members = await orgModel.listMembers(org.id);
    const me = members.find((m) => m.userId === ownerId);
    expect(me).toBeTruthy();

    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: me!.id,
      period: 'daily',
      periodAmountMicroUsd: 5_000_000,
    });

    await billingCaller.getMyBillingSources();
    expect(ensureMemberKeyMock).toHaveBeenCalledWith(me!.id);
  });

  it('N12: getMyBillingSources repairs a funded personal wallet that has no usable key', async () => {
    ensureUserKeyMock.mockClear();
    const { AicoBillingModel } = await import('@/database/models/aicoBilling');
    const billingCaller = aicoBillingRouter.createCaller(createTestContext(strangerId));
    await new AicoBillingModel(testDB).manualCreditUser({
      amountMicroUsd: 5_000_000,
      amountToman: 250_000,
      createdByUserId: strangerId,
      fxRateTomanPerUsd: 50_000,
      idempotencyKey: 'n12-fund-personal',
      userId: strangerId,
    });

    await billingCaller.getMyBillingSources();
    expect(ensureUserKeyMock).toHaveBeenCalledWith(strangerId);

    // The allow-gate path (`syncLive: false`) stays fast and never mints.
    ensureUserKeyMock.mockClear();
    await billingCaller.getMyBillingSources({ syncLive: false });
    expect(ensureUserKeyMock).not.toHaveBeenCalled();
  });

  it('N12: a placeholder key id is not reported as a provisioned key', async () => {
    const { AicoBillingModel } = await import('@/database/models/aicoBilling');
    const { userWallets } = await import('@/database/schemas/aicoOrganization');
    const billingCaller = aicoBillingRouter.createCaller(createTestContext(strangerId));
    await new AicoBillingModel(testDB).getOrCreateUserWallet(strangerId);
    await testDB
      .update(userWallets)
      .set({ openrouterKeyId: 'mock_placeholder_1' })
      .where(eq(userWallets.userId, strangerId));

    const wallet = await billingCaller.getMyWallet();

    expect(wallet.hasManagedKey).toBe(false);
  });

  it('convertToManagement requires a verified phone and rejects a second organization', async () => {
    const strangerCaller = organizationRouter.createCaller(createTestContext(strangerId));
    await expect(strangerCaller.convertToManagement({ name: 'No Phone Co' })).rejects.toMatchObject(
      { code: 'BAD_REQUEST', message: 'PHONE_VERIFICATION_REQUIRED' },
    );

    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const org = await ownerCaller.convertToManagement({ name: 'Verified Co' });
    expect(org.publicCode).toMatch(/^ORG/);

    // Owner already owns an org (created above) — a second upgrade must be rejected.
    await expect(ownerCaller.convertToManagement({ name: 'Second Co' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'ALREADY_HAS_ORGANIZATION',
    });
  });

  it('removed member cannot manage org after disable', async () => {
    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const created = await ownerCaller.create({ name: 'Remove RBAC' });
    // promote stranger briefly as admin via platform
    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
    const assigned = await platformCaller.assignManager({
      orgId: created.id,
      role: 'admin',
      userId: strangerId,
    });
    await ownerCaller.removeMember({ memberId: assigned.id, orgId: created.id });

    const strangerCaller = organizationRouter.createCaller(createTestContext(strangerId));
    await expect(strangerCaller.listMembers({ orgId: created.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('only owner can soft-delete organization; admin and stranger are forbidden', async () => {
    const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
    const created = await ownerCaller.create({ name: 'Delete Me Co' });

    const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
    await platformCaller.assignManager({
      orgId: created.id,
      role: 'admin',
      userId: memberId,
    });

    const adminCaller = organizationRouter.createCaller(createTestContext(memberId));
    await expect(
      adminCaller.deleteOrganization({ confirmName: 'Delete Me Co', orgId: created.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const strangerCaller = organizationRouter.createCaller(createTestContext(strangerId));
    await expect(
      strangerCaller.deleteOrganization({ confirmName: 'Delete Me Co', orgId: created.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      ownerCaller.deleteOrganization({ confirmName: 'Wrong', orgId: created.id }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'ORG_NAME_MISMATCH' });

    const deleted = await ownerCaller.deleteOrganization({
      confirmName: 'Delete Me Co',
      orgId: created.id,
    });
    expect(deleted.status).toBe('deleted');
    expect(disableAllOrgMemberKeysMock).toHaveBeenCalledWith(created.id);

    const mine = await ownerCaller.getMine();
    expect(mine.find((o) => o.id === created.id)).toBeUndefined();
  });

  describe('privilege escalation (AUTHZ-004)', () => {
    it('member cannot promote themselves via updateMemberRole', async () => {
      const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
      const created = await ownerCaller.create({ name: 'Escalation Org' });
      const invite = await ownerCaller.inviteMember({
        identifierType: 'email',
        identifierValue: 'member@rbac.test',
        orgId: created.id,
        role: 'member',
      });
      const memberCaller = organizationRouter.createCaller(createTestContext(memberId));
      await memberCaller.acceptInvite({ token: invite.inviteUrl.split('/invite/').at(-1)! });

      const members = await ownerCaller.listMembers({ orgId: created.id });
      const me = members.members.find((m) => m.userId === memberId)!;

      await expect(
        memberCaller.updateMemberRole({ memberId: me.id, orgId: created.id, role: 'admin' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        memberCaller.updateMemberRole({ memberId: me.id, orgId: created.id, role: 'owner' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('org admin cannot transfer ownership or promote anyone to owner', async () => {
      const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
      const created = await ownerCaller.create({ name: 'Admin Escalation Org' });

      const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
      const adminMember = await platformCaller.assignManager({
        orgId: created.id,
        role: 'admin',
        userId: strangerId,
      });

      const invite = await ownerCaller.inviteMember({
        identifierType: 'email',
        identifierValue: 'member@rbac.test',
        orgId: created.id,
        role: 'member',
      });
      const memberCaller = organizationRouter.createCaller(createTestContext(memberId));
      await memberCaller.acceptInvite({ token: invite.inviteUrl.split('/invite/').at(-1)! });

      const members = await ownerCaller.listMembers({ orgId: created.id });
      const memberRow = members.members.find((m) => m.userId === memberId)!;

      const adminCaller = organizationRouter.createCaller(createTestContext(strangerId));
      await expect(
        adminCaller.updateMemberRole({
          memberId: memberRow.id,
          orgId: created.id,
          role: 'owner',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'Only owner can transfer ownership' });
      await expect(
        adminCaller.updateMemberRole({
          memberId: adminMember.id,
          orgId: created.id,
          role: 'owner',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'Only owner can transfer ownership' });
    });

    it('org owner and admin cannot add platform admins', async () => {
      const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
      await ownerCaller.create({ name: 'Platform Gate Org' });

      const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));
      await platformCaller.assignManager({
        orgId: (await ownerCaller.getMine())[0]!.id,
        role: 'admin',
        userId: memberId,
      });

      const ownerPlatformAttempt = platformAdminRouter.createCaller(createTestContext(ownerId));
      await expect(
        ownerPlatformAttempt.addPlatformAdmin({
          email: 'member@rbac.test',
          password: 'Member1pass',
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

      const adminPlatformAttempt = platformAdminRouter.createCaller(createTestContext(memberId));
      await expect(
        adminPlatformAttempt.addPlatformAdmin({
          email: 'stranger@rbac.test',
          password: 'Stranger1pass',
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    });

    it('owner can transfer ownership via updateMemberRole (AUTHZ-001)', async () => {
      const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
      const created = await ownerCaller.create({ name: 'Transfer RBAC Org' });
      const invite = await ownerCaller.inviteMember({
        identifierType: 'email',
        identifierValue: 'member@rbac.test',
        orgId: created.id,
        role: 'member',
      });
      const memberCaller = organizationRouter.createCaller(createTestContext(memberId));
      await memberCaller.acceptInvite({ token: invite.inviteUrl.split('/invite/').at(-1)! });

      const members = await ownerCaller.listMembers({ orgId: created.id });
      const memberRow = members.members.find((m) => m.userId === memberId)!;
      const ownerRow = members.members.find((m) => m.userId === ownerId)!;

      await ownerCaller.updateMemberRole({
        memberId: memberRow.id,
        orgId: created.id,
        role: 'owner',
      });

      const after = await ownerCaller.listMembers({ orgId: created.id });
      expect(after.members.find((m) => m.userId === memberId)?.role).toBe('owner');
      expect(after.members.find((m) => m.userId === ownerId)?.role).toBe('admin');

      // New owner can manage; demoted former owner is now admin-only for delete.
      await expect(
        organizationRouter.createCaller(createTestContext(ownerId)).deleteOrganization({
          confirmName: 'Transfer RBAC Org',
          orgId: created.id,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      const newOwnerCaller = organizationRouter.createCaller(createTestContext(memberId));
      const mine = await newOwnerCaller.getMine();
      expect(mine.find((o) => o.id === created.id)?.myRole).toBe('owner');
      expect(ownerRow.id).toBeTruthy();
    });
  });

  describe('re-joining while a removal is unsettled (RI)', () => {
    const setup = async () => {
      const { organizationMembers } = await import('@/database/schemas/aicoOrganization');
      const ownerCaller = organizationRouter.createCaller(createTestContext(ownerId));
      const created = await ownerCaller.create({ name: 'Rejoin Router Org' });
      const invite = await ownerCaller.inviteMember({
        identifierType: 'email',
        identifierValue: 'member@rbac.test',
        orgId: created.id,
        role: 'member',
      });
      const memberCaller = organizationRouter.createCaller(createTestContext(memberId));
      await memberCaller.acceptInvite({ token: invite.inviteUrl.split('/invite/').at(-1)! });
      await testDB
        .update(organizationMembers)
        .set({ status: 'revocation_pending' })
        .where(eq(organizationMembers.userId, memberId));
      return { created, memberCaller, ownerCaller };
    };

    it('acceptInvite answers CONFLICT while the removal is still being settled', async () => {
      const { created, memberCaller, ownerCaller } = await setup();
      const second = await ownerCaller.inviteMember({
        identifierType: 'email',
        identifierValue: 'member@rbac.test',
        orgId: created.id,
        role: 'member',
      });

      await expect(
        memberCaller.acceptInvite({ token: second.inviteUrl.split('/invite/').at(-1)! }),
      ).rejects.toMatchObject({ code: 'CONFLICT', message: 'MEMBER_REMOVAL_IN_PROGRESS' });
    });

    it('platform assignManager answers CONFLICT for a member whose removal is unsettled', async () => {
      const { created } = await setup();
      const platformCaller = platformAdminRouter.createCaller(createAdminContext(operatorId));

      await expect(
        platformCaller.assignManager({ orgId: created.id, role: 'admin', userId: memberId }),
      ).rejects.toMatchObject({ code: 'CONFLICT', message: 'MEMBER_REMOVAL_IN_PROGRESS' });
    });
  });
});
