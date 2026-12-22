/**
 * Aico Phase 2 — Financial concurrency & money invariants
 * Maps: AICO-P1-005, AICO-P1-016, AICO-P1-017, AICO-P1-018, AICO-P1-025
 * Plus AICO-105: FIN-001 (pending period), FIN-002 (reclaim CAS), FIN-003 (idempotency)
 */
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '../../core/getTestDB';
import {
  memberBudgets,
  organizationMembers,
  organizations,
  walletTransactions,
} from '../../schemas/aicoOrganization';
import type { LobeChatDatabase } from '../../type';
import { AicoUsageLedgerModel } from '../aicoUsageLedger';
import { OrganizationModel } from '../organization';
import { cleanupAicoTables, isServerDb, seedUsers } from './aico.phase2.helpers';

const serverDB: LobeChatDatabase = await getTestDB();
const orgModel = new OrganizationModel(serverDB);

const ownerId = 'p2-fin-owner';
const memberAId = 'p2-fin-member-a';
const memberBId = 'p2-fin-member-b';

/** $1 = 1_000_000 micro-USD */
const usd = (n: number) => Math.round(n * 1_000_000);

beforeEach(async () => {
  await cleanupAicoTables(serverDB);
  await seedUsers(serverDB, [
    { email: 'fin-owner@example.com', id: ownerId },
    { email: 'fin-a@example.com', id: memberAId },
    { email: 'fin-b@example.com', id: memberBId },
  ]);
});

afterEach(async () => {
  await cleanupAicoTables(serverDB);
});

const setupOrgWithUsd = async (usdAmount: number) => {
  const org = await orgModel.createOrganization({ name: 'Fin Org', ownerUserId: ownerId });
  if (usdAmount > 0) {
    await orgModel.addManualCredit({
      amountMicroUsd: usd(usdAmount),
      amountToman: Math.round(usdAmount * 5000),
      createdByUserId: ownerId,
      fxRateTomanPerUsd: 5000,
      orgId: org.id,
    });
  }
  const inviteA = await orgModel.createInvite({
    identifierType: 'email',
    identifierValue: 'fin-a@example.com',
    invitedByUserId: ownerId,
    orgId: org.id,
    role: 'member',
  });
  const inviteB = await orgModel.createInvite({
    identifierType: 'email',
    identifierValue: 'fin-b@example.com',
    invitedByUserId: ownerId,
    orgId: org.id,
    role: 'member',
  });
  const { member: memberA } = await orgModel.acceptInvite({
    email: 'fin-a@example.com',
    token: inviteA.token,
    userId: memberAId,
  });
  const { member: memberB } = await orgModel.acceptInvite({
    email: 'fin-b@example.com',
    token: inviteB.token,
    userId: memberBId,
  });
  return { memberA, memberB, org };
};

describe('Aico financial concurrency & money invariants (Phase 2)', () => {
  it('AICO-P1-005: parallel allocate 80+80 on 100 must not leave negative balance', async () => {
    const { memberA, memberB, org } = await setupOrgWithUsd(100);

    const results = await Promise.allSettled([
      orgModel.allocateMemberCredit({
        createdByUserId: ownerId,
        orgId: org.id,
        orgMemberId: memberA.id,
        period: 'daily',
        periodAmountMicroUsd: usd(80),
      }),
      orgModel.allocateMemberCredit({
        createdByUserId: ownerId,
        orgId: org.id,
        orgMemberId: memberB.id,
        period: 'daily',
        periodAmountMicroUsd: usd(80),
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    const final = await orgModel.getById(org.id);
    const balance = Number(final?.walletBalanceMicroUsd ?? 0);
    const allocateTxs = await serverDB.query.walletTransactions.findMany({
      where: eq(walletTransactions.orgId, org.id),
    });
    const allocateCount = allocateTxs.filter((t) => t.type === 'allocate').length;
    const allocatedSum = allocateTxs
      .filter((t) => t.type === 'allocate')
      .reduce((s, t) => s + Number(t.amountMicroUsd), 0);

    expect(balance).toBeGreaterThanOrEqual(0);
    expect(fulfilled.length + rejected.length).toBe(2);
    expect(fulfilled.length).toBeLessThanOrEqual(1);
    expect(allocateCount).toBe(fulfilled.length);
    // starting 100 USD = remaining + allocated (ignore manual_credit row)
    expect(balance + allocatedSum).toBe(usd(100));
  });

  it('AICO-P1-005: CAS still holds when JS read would be stale', async () => {
    const { memberA, memberB, org } = await setupOrgWithUsd(100);

    // Force both transactions to observe a stale high balance in the pre-check read.
    // The SQL WHERE wallet_balance_micro_usd >= amount must still prevent overspend.
    const originalTransaction = serverDB.transaction.bind(serverDB);
    (serverDB as { transaction: typeof serverDB.transaction }).transaction = async (fn) =>
      originalTransaction(async (tx) => {
        const originalFindFirst = tx.query.organizations.findFirst.bind(tx.query.organizations);
        // Monkeypatching drizzle's overloaded query builder — the stub only
        // needs to satisfy the runtime call, not the full generic signature.
        tx.query.organizations.findFirst = (async (opts: never) => {
          const row = await originalFindFirst(opts);
          if (row && row.id === org.id) {
            return { ...row, walletBalanceMicroUsd: usd(100) };
          }
          return row;
        }) as typeof tx.query.organizations.findFirst;
        return fn(tx);
      });

    try {
      await orgModel.allocateMemberCredit({
        createdByUserId: ownerId,
        orgId: org.id,
        orgMemberId: memberA.id,
        period: 'daily',
        periodAmountMicroUsd: usd(80),
      });
      await expect(
        orgModel.allocateMemberCredit({
          createdByUserId: ownerId,
          orgId: org.id,
          orgMemberId: memberB.id,
          period: 'daily',
          periodAmountMicroUsd: usd(80),
        }),
      ).rejects.toThrow(/INSUFFICIENT_ORG_BALANCE/);
    } finally {
      (serverDB as { transaction: typeof serverDB.transaction }).transaction = originalTransaction;
    }

    const final = await orgModel.getById(org.id);
    expect(Number(final?.walletBalanceMicroUsd)).toBe(usd(20));
  });

  it('AICO-P1-005: many parallel allocations exceeding balance conserve non-negative USD', async () => {
    const { memberA, org } = await setupOrgWithUsd(50);
    const amounts = [20, 20, 20, 20, 20]; // total 100 > 50

    const results = await Promise.allSettled(
      amounts.map((amount) =>
        orgModel.allocateMemberCredit({
          createdByUserId: ownerId,
          orgId: org.id,
          orgMemberId: memberA.id,
          period: 'daily',
          periodAmountMicroUsd: usd(amount),
        }),
      ),
    );

    const final = await orgModel.getById(org.id);
    const balance = Number(final?.walletBalanceMicroUsd ?? 0);
    const budget = await orgModel.getMemberBudget(memberA.id);

    expect(balance).toBeGreaterThanOrEqual(0);
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    // set-cap: all target $20 — first debits $20; later identical sets are no-ops
    expect(Number(budget?.periodAmountMicroUsd ?? 0)).toBe(usd(20));
    expect(Number(budget?.periodAmountMicroUsd ?? 0) + balance).toBe(usd(50));
  });

  it('AICO-P1-005: rejects zero/negative allocate amounts', async () => {
    const { memberA, org } = await setupOrgWithUsd(10);

    await expect(
      orgModel.allocateMemberCredit({
        createdByUserId: ownerId,
        orgId: org.id,
        orgMemberId: memberA.id,
        period: 'daily',
        periodAmountMicroUsd: 0,
      }),
    ).rejects.toThrow(/POSITIVE/i);

    await expect(
      orgModel.allocateMemberCredit({
        createdByUserId: ownerId,
        orgId: org.id,
        orgMemberId: memberA.id,
        period: 'daily',
        periodAmountMicroUsd: -5,
      }),
    ).rejects.toThrow(/POSITIVE/i);
  });

  it('AICO-P1-017: micro-USD allocate set-cap conserves exactly', async () => {
    const { memberA, org } = await setupOrgWithUsd(1);
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: 100_000, // $0.10
    });
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: 200_000,
    });
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: 300_000,
    });

    const final = await orgModel.getById(org.id);
    const budget = await orgModel.getMemberBudget(memberA.id);
    const remaining = Number(final?.walletBalanceMicroUsd ?? 0);
    const allocated = Number(budget?.periodAmountMicroUsd ?? 0);
    // set-cap: deltas 100k + 100k + 100k = 300k reserved; wallet 700k
    expect(allocated).toBe(300_000);
    expect(remaining + allocated).toBe(usd(1));
    expect(remaining).toBeGreaterThanOrEqual(0);
  });

  it('AICO-P1-025: allocate tx rows exist for every successful debit', async () => {
    const { memberA, org } = await setupOrgWithUsd(30);
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(10),
    });
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(5),
    });

    const txs = await serverDB.query.walletTransactions.findMany({
      where: eq(walletTransactions.orgId, org.id),
    });
    const allocates = txs.filter((t) => t.type === 'allocate');
    expect(allocates).toHaveLength(2);
    expect(allocates.reduce((s, t) => s + Number(t.amountMicroUsd), 0)).toBe(usd(15));
  });

  it.skipIf(!isServerDb())(
    'AICO-P1-005 (server-db): genuine overlapping DB transactions with barrier',
    async () => {
      const { memberA, memberB, org } = await setupOrgWithUsd(100);

      const barrier = Promise.withResolvers<void>();
      const hold = serverDB.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM organizations WHERE id = ${org.id} FOR UPDATE`);
        await barrier.promise;
      });

      const allocPromise = Promise.allSettled([
        orgModel.allocateMemberCredit({
          createdByUserId: ownerId,
          orgId: org.id,
          orgMemberId: memberA.id,
          period: 'daily',
          periodAmountMicroUsd: usd(80),
        }),
        orgModel.allocateMemberCredit({
          createdByUserId: ownerId,
          orgId: org.id,
          orgMemberId: memberB.id,
          period: 'daily',
          periodAmountMicroUsd: usd(80),
        }),
      ]);

      await new Promise((r) => setTimeout(r, 50));
      barrier.resolve();
      await hold;
      const results = await allocPromise;

      const final = await orgModel.getById(org.id);
      expect(Number(final?.walletBalanceMicroUsd)).toBeGreaterThanOrEqual(0);
      expect(results.filter((r) => r.status === 'fulfilled').length).toBeLessThanOrEqual(1);
    },
  );
});

describe('AICO-105 FIN-001 pending period reservation', () => {
  it('period-type change queues pending without stacking reserved beyond current+pending', async () => {
    const { memberA, org } = await setupOrgWithUsd(100);
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(40),
    });

    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'monthly',
      periodAmountMicroUsd: usd(20),
    });

    let budget = await orgModel.getMemberBudget(memberA.id);
    expect(budget?.period).toBe('daily');
    expect(Number(budget?.periodAmountMicroUsd)).toBe(usd(40));
    expect(budget?.pendingPeriod).toBe('monthly');
    expect(Number(budget?.pendingPeriodAmountMicroUsd)).toBe(usd(20));
    expect(Number(budget?.reservedMicroUsd)).toBe(usd(60));

    // Replace pending — refund prior pending, do not stack.
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'weekly',
      periodAmountMicroUsd: usd(10),
    });

    budget = await orgModel.getMemberBudget(memberA.id);
    expect(budget?.pendingPeriod).toBe('weekly');
    expect(Number(budget?.pendingPeriodAmountMicroUsd)).toBe(usd(10));
    expect(Number(budget?.periodAmountMicroUsd)).toBe(usd(40));
    expect(Number(budget?.reservedMicroUsd)).toBe(usd(50));

    const orgRow = await orgModel.getById(org.id);
    // 100 - 40 - 20 + 20 (refund) - 10 = 50
    expect(Number(orgRow?.walletBalanceMicroUsd)).toBe(usd(50));
  });

  it('rejects legacy total period on new allocate', async () => {
    const { memberA, org } = await setupOrgWithUsd(10);
    await expect(
      orgModel.allocateMemberCredit({
        createdByUserId: ownerId,
        orgId: org.id,
        orgMemberId: memberA.id,
        period: 'total',
        periodAmountMicroUsd: usd(5),
      }),
    ).rejects.toThrow(/PERIOD_NOT_ALLOWED/);
  });

  it('legacy total → daily applies immediately without stuck pending', async () => {
    const { memberA, org } = await setupOrgWithUsd(100);
    // Grandfathered total budget (cannot be created via allocate).
    await serverDB.insert(memberBudgets).values({
      isActive: true,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'total',
      periodAmountMicroUsd: usd(40),
      renewalStatus: 'active',
      reservedMicroUsd: usd(40),
    });
    await serverDB
      .update(organizations)
      .set({ walletBalanceMicroUsd: usd(60) })
      .where(eq(organizations.id, org.id));

    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(25),
    });

    const budget = await orgModel.getMemberBudget(memberA.id);
    expect(budget?.period).toBe('daily');
    expect(budget?.pendingPeriod).toBeNull();
    expect(budget?.pendingPeriodAmountMicroUsd).toBeNull();
    expect(Number(budget?.periodAmountMicroUsd)).toBe(usd(25));
    expect(Number(budget?.reservedMicroUsd)).toBe(usd(25));
    expect(budget?.openrouterLimitReset).toBe('daily');
    expect(budget?.nextRenewalAt).toBeTruthy();

    const orgRow = await orgModel.getById(org.id);
    // 60 + 15 (refund delta 40→25) = 75
    expect(Number(orgRow?.walletBalanceMicroUsd)).toBe(usd(75));
  });

  it('dashboard shortfall excludes prepaid pending next-cap', async () => {
    const { memberA, memberB, org } = await setupOrgWithUsd(100);
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(40),
    });
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'monthly',
      periodAmountMicroUsd: usd(20),
    });
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberB.id,
      period: 'weekly',
      periodAmountMicroUsd: usd(10),
    });

    const stats = await orgModel.getOrgDashboardStats(org.id);
    // A: prepaid pending → 0 at renewal; B: no pending → 10
    expect(stats.grossNextRenewalMicroUsd).toBe(usd(10));
    // wallet = 100 - 40 - 20 - 10 = 30; shortfall = max(0, 10 - 30) = 0
    expect(stats.shortfallMicroUsd).toBe(0);
  });

  it('same-period allocate sets cap instead of topping up', async () => {
    const { memberA, org } = await setupOrgWithUsd(100);
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(5),
    });
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(10),
    });
    const budget = await orgModel.getMemberBudget(memberA.id);
    expect(Number(budget?.periodAmountMicroUsd)).toBe(usd(10));
    const orgRow = await orgModel.getById(org.id);
    // 100 - 5 - 5 (delta) = 90
    expect(Number(orgRow?.walletBalanceMicroUsd)).toBe(usd(90));
  });
});

describe('AICO-105 FIN-002 reclaim idempotency', () => {
  it('reclaimMemberRemainingCredit credits only once under double call', async () => {
    const { memberA, org } = await setupOrgWithUsd(100);
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(40),
    });

    const before = await orgModel.getById(org.id);
    const beforeBalance = Number(before?.walletBalanceMicroUsd ?? 0);

    const first = await orgModel.reclaimMemberRemainingCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      remainingMicroUsd: usd(25),
    });
    expect(Number(first.organization.walletBalanceMicroUsd)).toBe(beforeBalance + usd(25));
    expect(first.transaction).toBeTruthy();

    const second = await orgModel.reclaimMemberRemainingCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      remainingMicroUsd: usd(25),
    });
    // Second reclaim must not invent another +25.
    expect(Number(second.organization.walletBalanceMicroUsd)).toBe(beforeBalance + usd(25));
    expect(second.transaction).toBeNull();

    const budget = await orgModel.getMemberBudget(memberA.id);
    expect(budget?.renewalStatus).toBe('settled');
    expect(budget?.isActive).toBe(false);
    expect(Number(budget?.reservedMicroUsd)).toBe(0);

    const txs = await serverDB.query.walletTransactions.findMany({
      where: eq(walletTransactions.orgId, org.id),
    });
    expect(txs.filter((t) => t.type === 'reclaim')).toHaveLength(1);
  });

  it('reclaimMemberRemainingCredit clamps non-positive remaining to 0', async () => {
    const { memberA, org } = await setupOrgWithUsd(50);
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(10),
    });
    const before = await orgModel.getById(org.id);

    const result = await orgModel.reclaimMemberRemainingCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      remainingMicroUsd: Number.NaN as unknown as number,
    });

    expect(Number(result.organization.walletBalanceMicroUsd)).toBe(
      Number(before?.walletBalanceMicroUsd),
    );
  });
});

describe('AICO-105 FIN-003 credit/allocate idempotency keys', () => {
  it('addManualCredit with same idempotencyKey does not double credit', async () => {
    const org = await orgModel.createOrganization({ name: 'Idem Org', ownerUserId: ownerId });
    const key = 'idem-org-credit-001';

    const first = await orgModel.addManualCredit({
      amountMicroUsd: usd(10),
      amountToman: 50_000,
      createdByUserId: ownerId,
      fxRateTomanPerUsd: 5000,
      idempotencyKey: key,
      orgId: org.id,
    });
    const second = await orgModel.addManualCredit({
      amountMicroUsd: usd(10),
      amountToman: 50_000,
      createdByUserId: ownerId,
      fxRateTomanPerUsd: 5000,
      idempotencyKey: key,
      orgId: org.id,
    });

    expect(second.transaction!.id).toBe(first.transaction!.id);
    expect(Number(second.organization.walletBalanceMicroUsd)).toBe(usd(10));
  });

  it('allocateMemberCredit with same idempotencyKey does not double allocate', async () => {
    const { memberA, org } = await setupOrgWithUsd(50);
    const key = 'idem-allocate-001';

    const first = await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      idempotencyKey: key,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(10),
    });
    const second = await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      idempotencyKey: key,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(10),
    });

    expect(second.transaction!.id).toBe(first.transaction!.id);
    const orgRow = await orgModel.getById(org.id);
    expect(Number(orgRow?.walletBalanceMicroUsd)).toBe(usd(40));
    const budget = await orgModel.getMemberBudget(memberA.id);
    expect(Number(budget?.periodAmountMicroUsd)).toBe(usd(10));
  });
});

describe('AICO-105 FIN-005 wallet tx balance audit trail', () => {
  it('addManualCredit records previous and new org balances', async () => {
    const org = await orgModel.createOrganization({ name: 'Audit Org', ownerUserId: ownerId });
    await orgModel.addManualCredit({
      amountMicroUsd: usd(20),
      amountToman: 100_000,
      createdByUserId: ownerId,
      fxRateTomanPerUsd: 5000,
      orgId: org.id,
    });

    const { organization, transaction } = await orgModel.addManualCredit({
      amountMicroUsd: usd(5),
      amountToman: 25_000,
      createdByUserId: ownerId,
      fxRateTomanPerUsd: 5000,
      orgId: org.id,
    });

    expect(transaction.balanceBeforeMicroUsd).toBe(usd(20));
    expect(transaction.balanceAfterMicroUsd).toBe(usd(25));
    expect(transaction.balanceBeforeToman).toBe(100_000);
    expect(transaction.balanceAfterToman).toBe(125_000);
    expect(Number(organization.walletBalanceMicroUsd)).toBe(usd(25));
  });

  it('allocateMemberCredit and reclaimMemberRemainingCredit record balance snapshots', async () => {
    const { memberA, org } = await setupOrgWithUsd(50);

    const allocated = await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: usd(20),
    });
    expect(allocated.transaction!.balanceBeforeMicroUsd).toBe(usd(50));
    expect(allocated.transaction!.balanceAfterMicroUsd).toBe(usd(30));

    const reclaimed = await orgModel.reclaimMemberRemainingCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      remainingMicroUsd: usd(12),
    });
    expect(reclaimed.transaction).not.toBeNull();
    expect(reclaimed.transaction!.balanceBeforeMicroUsd).toBe(usd(30));
    expect(reclaimed.transaction!.balanceAfterMicroUsd).toBe(usd(42));
  });
});

describe('usage ledger holds on member budgets', () => {
  const allocateDaily = async (amount: number) => {
    const { memberA, org } = await setupOrgWithUsd(10);
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: amount,
    });
    return { memberA, org };
  };

  it('reclaims cycle minus settled minus held under the row lock, ignoring the passed amount', async () => {
    const { memberA, org } = await allocateDaily(1_000_000);
    await serverDB
      .update(memberBudgets)
      .set({ heldMicroUsd: 300_000, settledUsageMicroUsd: 200_000 })
      .where(eq(memberBudgets.orgMemberId, memberA.id));
    const before = Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd ?? 0);

    const result = await orgModel.reclaimMemberRemainingCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      remainingMicroUsd: 900_000,
      useLedgerRemaining: true,
    });

    expect(Number(result.organization.walletBalanceMicroUsd)).toBe(before + 500_000);
  });

  it('never lowers a cap below settled plus held spend', async () => {
    const { memberA, org } = await allocateDaily(1_000_000);
    await serverDB
      .update(memberBudgets)
      .set({ heldMicroUsd: 300_000, settledUsageMicroUsd: 200_000 })
      .where(eq(memberBudgets.orgMemberId, memberA.id));

    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: memberA.id,
      period: 'daily',
      periodAmountMicroUsd: 100_000,
    });

    const budget = await orgModel.getMemberBudget(memberA.id);
    expect(Number(budget?.periodAmountMicroUsd)).toBe(500_000);
  });

  it.skipIf(!isServerDb())(
    'a reclaim racing holds never refunds money a successful hold reserved',
    async () => {
      const { memberA, org } = await allocateDaily(1_000_000);
      const budget = (await orgModel.getMemberBudget(memberA.id))!;
      const ledger = new AicoUsageLedgerModel(serverDB);
      const before = Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd ?? 0);

      const [holds, reclaim] = await Promise.all([
        Promise.all(
          Array.from({ length: 10 }, () =>
            ledger.placeHold({
              billingSource: 'organization',
              estInputTokens: 0,
              holdRawMicroUsd: 100_000,
              maxOpenHolds: 64,
              maxOutputTokens: 0,
              modelId: 'glm-5.3-flash',
              modelMultiplierBp: 10_000,
              multiplierBp: 10_000,
              operation: 'chat',
              pricedModelId: 'glm-5.3-flash',
              subject: {
                budgetId: budget.id,
                orgId: org.id,
                orgMemberId: memberA.id,
                type: 'budget',
                userId: memberAId,
              },
              ttlSeconds: 900,
            }),
          ),
        ),
        orgModel.reclaimMemberRemainingCredit({
          createdByUserId: ownerId,
          orgId: org.id,
          orgMemberId: memberA.id,
          remainingMicroUsd: 1_000_000,
          useLedgerRemaining: true,
        }),
      ]);

      const placed = holds.filter((h) => h.ok).length;
      const refunded = Number(reclaim.organization.walletBalanceMicroUsd) - before;
      expect(refunded).toBeLessThanOrEqual(1_000_000 - placed * 100_000);
    },
  );
});

describe('D1 / N9: org wallet writes against a concurrent delete or credit', () => {
  const credit = (orgId: string, amount: number) =>
    orgModel.addManualCredit({
      amountMicroUsd: usd(amount),
      amountToman: amount * 5000,
      createdByUserId: ownerId,
      fxRateTomanPerUsd: 5000,
      orgId,
    });

  it('N9: refuses to credit a deleted organization', async () => {
    const { org } = await setupOrgWithUsd(10);
    await orgModel.softDeleteOrganization({ confirmName: org.name, orgId: org.id });

    await expect(credit(org.id, 5)).rejects.toThrow('ORG_DELETED');
    const after = await orgModel.getById(org.id);
    expect(Number(after?.walletBalanceMicroUsd)).toBe(0);
  });

  it.skipIf(!isServerDb())(
    'D1 (server-db): a credit racing a delete is either forfeited on the books or refused',
    async () => {
      const { org } = await setupOrgWithUsd(10);

      const results = await Promise.allSettled([
        orgModel.softDeleteOrganization({ confirmName: org.name, orgId: org.id }),
        credit(org.id, 5),
      ]);
      expect(results[0].status).toBe('fulfilled');

      const after = await orgModel.getById(org.id);
      expect(Number(after?.walletBalanceMicroUsd)).toBe(0);
      const [forfeit] = await serverDB
        .select()
        .from(walletTransactions)
        .where(eq(walletTransactions.description, 'Balance forfeited on organization deletion'));
      // Credited first: the forfeit covers it. Refused: only the original $10.
      const expected = results[1].status === 'fulfilled' ? usd(15) : usd(10);
      expect(-Number(forfeit.amountMicroUsd)).toBe(expected);
    },
  );

  it.skipIf(!isServerDb())(
    'D1 (server-db): concurrent credits chain their before/after balances',
    async () => {
      const { org } = await setupOrgWithUsd(0);

      await Promise.all(Array.from({ length: 10 }, () => credit(org.id, 1)));

      const rows = await serverDB
        .select()
        .from(walletTransactions)
        .where(eq(walletTransactions.orgId, org.id));
      const befores = rows.map((r) => Number(r.balanceBeforeMicroUsd)).sort((a, b) => a - b);
      expect(befores).toEqual(Array.from({ length: 10 }, (_, i) => usd(i)));
    },
  );
});

describe('Stage D: allocate', () => {
  const allocate = (
    orgId: string,
    orgMemberId: string,
    amountUsd: number,
    idempotencyKey?: string,
  ) =>
    orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      idempotencyKey,
      orgId,
      orgMemberId,
      period: 'daily',
      periodAmountMicroUsd: usd(amountUsd),
    });

  describe('N8: members who have left', () => {
    it.each(['left', 'revocation_pending'] as const)(
      'refuses to fund a %s member and leaves the org wallet alone',
      async (status) => {
        const { memberA, org } = await setupOrgWithUsd(100);
        await serverDB
          .update(organizationMembers)
          .set({ status })
          .where(eq(organizationMembers.id, memberA.id));

        await expect(allocate(org.id, memberA.id, 50)).rejects.toThrow('MEMBER_NOT_ACTIVE');

        expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(usd(100));
        expect(await orgModel.getMemberBudget(memberA.id)).toBeFalsy();
      },
    );

    it.skipIf(!isServerDb())('rechecks membership after waiting for a budget lock', async () => {
      const { memberA, org } = await setupOrgWithUsd(100);
      await allocate(org.id, memberA.id, 10);
      const locked = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const removal = serverDB.transaction(async (tx) => {
        await tx
          .select()
          .from(memberBudgets)
          .where(eq(memberBudgets.orgMemberId, memberA.id))
          .for('update');
        locked.resolve();
        await release.promise;
        await tx
          .update(organizationMembers)
          .set({ status: 'revocation_pending' })
          .where(eq(organizationMembers.id, memberA.id));
      });
      await Promise.race([locked.promise, removal]);
      const pending = expect(allocate(org.id, memberA.id, 50)).rejects.toThrow('MEMBER_NOT_ACTIVE');
      await new Promise((resolve) => setTimeout(resolve, 100));
      release.resolve();
      await Promise.all([removal, pending]);
      expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(usd(90));
      expect(Number((await orgModel.getMemberBudget(memberA.id))?.periodAmountMicroUsd)).toBe(
        usd(10),
      );
    });

    it('still funds an active member', async () => {
      const { memberA, org } = await setupOrgWithUsd(100);

      await allocate(org.id, memberA.id, 50);

      expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(usd(50));
    });
  });

  describe('D2: idempotency keys', () => {
    it('refuses a key already used for a different member, debiting nothing', async () => {
      const { memberA, memberB, org } = await setupOrgWithUsd(100);
      await allocate(org.id, memberA.id, 10, 'stage-d-key-1');

      await expect(allocate(org.id, memberB.id, 10, 'stage-d-key-1')).rejects.toThrow(
        'IDEMPOTENCY_KEY_CONFLICT',
      );

      expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(usd(90));
      expect(await orgModel.getMemberBudget(memberB.id)).toBeFalsy();
    });

    it('a conflicting request that loses the race rolls back and an identical retry replays', async () => {
      const { memberA, org } = await setupOrgWithUsd(100);
      const first = await allocate(org.id, memberA.id, 10, 'stage-d-key-2');
      // The retry's pre-check missed (the winner committed after it looked), so
      // the insert is what meets the unique key.
      vi.spyOn(serverDB.query.walletTransactions, 'findFirst').mockResolvedValueOnce(undefined);

      // A different amount stands in for the racing request's own debit, so the
      // insert (and not the "same cap, nothing to do" shortcut) is what runs.
      await expect(allocate(org.id, memberA.id, 12, 'stage-d-key-2')).rejects.toThrow(
        'IDEMPOTENCY_KEY_CONFLICT',
      );
      const second = await allocate(org.id, memberA.id, 10, 'stage-d-key-2');

      expect(second.transaction?.id).toBe(first.transaction?.id);
      expect(Number((await orgModel.getById(org.id))?.walletBalanceMicroUsd)).toBe(usd(90));
      vi.restoreAllMocks();
    });
  });
});
