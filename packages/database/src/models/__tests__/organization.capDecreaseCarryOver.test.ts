/**
 * QA M04 — lowering a same-period cap below already-consumed spend floors the
 * current cycle at what was spent, but the NEXT cycle must fund the amount
 * the manager actually requested, not the floored current cap.
 */
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../core/getTestDB';
import { memberBudgets, organizations } from '../../schemas/aicoOrganization';
import type { LobeChatDatabase } from '../../type';
import { nextCycleAmount } from '../../utils/aicoMoney';
import { OrganizationModel } from '../organization';
import { cleanupAicoTables, seedUsers } from './aico.phase2.helpers';

const serverDB: LobeChatDatabase = await getTestDB();
const orgModel = new OrganizationModel(serverDB);
const ownerId = 'capcarry-owner';
const memberUserId = 'capcarry-member';
const usd = (n: number) => Math.round(n * 1_000_000);

const setup = async () => {
  const org = await orgModel.createOrganization({ name: 'Cap Carry Org', ownerUserId: ownerId });
  await orgModel.addManualCredit({
    amountMicroUsd: usd(100),
    amountToman: 5_000_000,
    createdByUserId: ownerId,
    fxRateTomanPerUsd: 50_000,
    orgId: org.id,
  });
  const invite = await orgModel.createInvite({
    identifierType: 'email',
    identifierValue: 'capcarry-member@example.com',
    invitedByUserId: ownerId,
    orgId: org.id,
    role: 'member',
  });
  const { member } = await orgModel.acceptInvite({
    email: 'capcarry-member@example.com',
    token: invite.token,
    userId: memberUserId,
  });
  await orgModel.allocateMemberCredit({
    createdByUserId: ownerId,
    orgId: org.id,
    orgMemberId: member.id,
    period: 'monthly',
    periodAmountMicroUsd: usd(5),
  });
  return { member, org };
};

const readBudget = async (memberId: string) =>
  (await serverDB.query.memberBudgets.findFirst({
    where: eq(memberBudgets.orgMemberId, memberId),
  }))!;

const orgBalance = async (orgId: string) =>
  Number(
    (await serverDB.query.organizations.findFirst({ where: eq(organizations.id, orgId) }))
      ?.walletBalanceMicroUsd,
  );

beforeEach(async () => {
  await cleanupAicoTables(serverDB);
  await seedUsers(serverDB, [
    { email: 'capcarry-owner@example.com', id: ownerId },
    { email: 'capcarry-member@example.com', id: memberUserId },
  ]);
});

afterEach(async () => {
  await cleanupAicoTables(serverDB);
});

describe('allocateMemberCredit cap decrease below consumed spend (QA M04)', () => {
  it('keeps this cycle floored at consumed spend but renews at the requested amount', async () => {
    const { member, org } = await setup();

    // $4 of the $5 monthly cap is already spent this cycle.
    await serverDB
      .update(memberBudgets)
      .set({ settledUsageMicroUsd: usd(4) })
      .where(eq(memberBudgets.orgMemberId, member.id));

    // Manager lowers the monthly cap to $1.
    const allocated = await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: member.id,
      period: 'monthly',
      periodAmountMicroUsd: usd(1),
    });

    // QA M05/M06: the receipt states requested vs actually applied amounts.
    expect(allocated.transaction?.metadata).toMatchObject({
      effectivePeriodAmountMicroUsd: usd(4),
      requestedPeriod: 'monthly',
      requestedPeriodAmountMicroUsd: usd(1),
    });

    const budget = await readBudget(member.id);
    // Current cycle cannot shrink below what was already spent.
    expect(budget.periodAmountMicroUsd).toBe(usd(4));
    // The requested $1 is carried as next cycle's amount.
    expect(budget.renewalAmountMicroUsd).toBe(usd(1));
    expect(nextCycleAmount(budget)).toBe(usd(1));
    // Org was credited back only the unfunded slice ($5 -> $4 this cycle).
    expect(await orgBalance(org.id)).toBe(usd(100) - usd(4));
  });
});
