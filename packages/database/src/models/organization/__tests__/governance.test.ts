import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../../core/getTestDB';
import {
  aicoKeyOutbox,
  memberBudgetCycles,
  memberBudgets,
  organizationMembers,
  orgAuditLogs,
  orgBudgetRequests,
  orgGrantEvents,
  orgNotices,
} from '../../../schemas/aicoOrganization';
import { cleanupAicoTables, seedUsers } from '../../__tests__/aico.phase2.helpers';
import { OrganizationModel } from '../../organization';
import { editWorkspace } from '../edits';
import { setTeamLimits } from '../governance';
import { decideQuota, expireRequests, requestQuota, stepAmount } from '../requests';
import {
  readWorkspace,
  removeFromWorkspace,
  setAdmin,
  transferOwner,
  withActor,
} from '../workspace';

const db = await getTestDB();
const model = new OrganizationModel(db);
const owner = 'owner';
beforeEach(async () => {
  await cleanupAicoTables(db);
  await seedUsers(
    db,
    [owner, 'a', 'b', 'c', 'other'].map((id) => ({ id, email: id + '@example.com' })),
  );
});
async function setup() {
  const { id: orgId } = await model.createOrganization({ ownerUserId: owner, name: 'first' });
  const team = await model.createTeam({ name: 'Design', orgId });
  const a = await model.assignManager({ userId: 'a', orgId, role: 'member' });
  const b = await model.assignManager({ userId: 'b', orgId, role: 'member' });
  const member = { orgId, orgMemberId: a.id };
  const target = { orgId, memberId: a.id, generation: a.membershipGeneration };
  const teamId = team.id;
  await model.assignMemberToTeam({ ...member, teamId, actorUserId: owner });
  await model.addManualCredit({ orgId, amountToman: 500, amountMicroUsd: 2000 });
  const cap = async (cap: number, seats: number | null = null, revision = 0) =>
    withActor(db, orgId, owner, [], (tx, actor) =>
      setTeamLimits(tx, actor, { orgId, teamId, cap, seats, delegate: true, revision }),
    );
  const appoint = async () =>
    withActor(db, orgId, owner, [b.id], (tx, actor) =>
      setAdmin(tx, actor, {
        orgId,
        teamId,
        enabled: true,
        memberId: b.id,
        generation: b.membershipGeneration,
      }),
    );
  const allocate = (amount: number) =>
    model.allocateMemberCredit({
      ...member,
      createdByUserId: owner,
      period: 'daily',
      periodAmountMicroUsd: amount,
    });
  return { orgId, member, teamId, a, b, cap, target, allocate, appoint };
}
const workspace = (orgId: string, userId: string) =>
  db.transaction((tx) => readWorkspace(tx, orgId, userId));
describe('organization workspace', () => {
  it('isolates delegated reviewers from wallets, unrelated teams, self-approval and managers', async () => {
    const { orgId, cap, appoint, b, a } = await setup();
    await cap(1000);
    await appoint();
    const request = await requestQuota(db, 'a', { orgId });
    const view = await workspace(orgId, 'b');
    expect(view.wallet).toBeNull();
    expect(view.members.map((m) => m.id).sort()).toEqual([a.id, b.id].sort());
    expect(view.audit).toEqual([]);
    expect(view.requests).toHaveLength(1);
    expect((await workspace(orgId, 'a')).members).toHaveLength(1);
    await expect(workspace(orgId, 'other')).rejects.toThrow('ORG_MEMBERSHIP_REQUIRED');
    const approval = {
      orgId,
      requestId: request.id,
      decision: 'approve',
      amount: 800,
      period: 'daily',
    } as const;
    await expect(decideQuota(db, 'a', approval)).rejects.toThrow();
    await decideQuota(db, 'b', approval);
    expect((await decideQuota(db, 'b', approval)).status).toBe('approved');
    await expect(decideQuota(db, 'b', { ...approval, amount: 799 })).rejects.toThrow(
      'REQUEST_UNAVAILABLE',
    );
    expect((await model.getById(orgId))?.walletBalanceMicroUsd).toBe(1200);
    expect(await db.select().from(orgGrantEvents)).toHaveLength(1);
    expect(await db.select().from(aicoKeyOutbox)).toHaveLength(1);
  });
  it('keeps whole-cycle spend and holds private after a mid-cycle team transfer', async () => {
    const { orgId, member, a, teamId, appoint, allocate } = await setup();
    const previousTeam = (await model.getDefaultTeam(orgId))!;
    await model.assignMemberToTeam({ ...member, teamId: previousTeam.id, actorUserId: owner });
    await appoint();
    const { budget } = await allocate(500);
    await db
      .update(memberBudgets)
      .set({ settledUsageMicroUsd: 173, heldMicroUsd: 49 })
      .where(eq(memberBudgets.id, budget.id));
    expect((await workspace(orgId, 'b')).members.some((row) => row.id === a.id)).toBe(false);
    await model.assignMemberToTeam({ ...member, teamId, actorUserId: owner });

    const lead = await workspace(orgId, 'b');
    expect(lead.members.find((row) => row.id === a.id)).toMatchObject({
      teamId,
      amount: 500,
      held: null,
      spent: null,
    });
    expect(lead.teams.find((team) => team.id === teamId)?.committed).toBe(500);
    expect(lead.cycles).toEqual([]);
    await expect(
      editWorkspace(db, 'b', {
        orgId,
        memberIds: [a.id],
        amount: 250,
        period: 'daily',
      }),
    ).rejects.toThrow('ORG_MANAGER_REQUIRED');

    await model.assignManager({ userId: 'c', orgId, role: 'admin' });
    for (const viewer of [owner, 'c', 'a']) {
      const view = await workspace(orgId, viewer);
      expect(view.members.find((row) => row.id === a.id)).toMatchObject({
        amount: 500,
        spent: 173,
        held: 49,
      });
    }
  });
  it('charges each temporary step against the base, preserves prepayment and rejects overflow without side effects', async () => {
    const { orgId, member, allocate, cap } = await setup();
    await cap(600);
    await allocate(400);
    await model.allocateMemberCredit({
      ...member,
      period: 'monthly',
      periodAmountMicroUsd: 300,
      createdByUserId: owner,
    });
    for (let i = 0; i < 2; i++) {
      const { id } = await requestQuota(db, 'a', { orgId, rate: 25 });
      await decideQuota(db, owner, { orgId, requestId: id, decision: 'approve' });
    }
    const { id } = await requestQuota(db, 'a', { orgId, rate: 25 });
    await expect(
      decideQuota(db, owner, { orgId, requestId: id, decision: 'approve' }),
    ).rejects.toThrow('TEAM_CAP_EXCEEDED');
    expect(await model.getMemberBudgetForOrg(member)).toMatchObject({
      periodAmountMicroUsd: 600,
      baseAmountMicroUsd: 400,
      temporaryMicroUsd: 200,
      reservedMicroUsd: 900,
      pendingPeriodAmountMicroUsd: 300,
      renewalAmountMicroUsd: 400,
    });
    expect((await model.getById(orgId))?.walletBalanceMicroUsd).toBe(1100);
    expect(await db.select().from(orgGrantEvents)).toHaveLength(2);
    expect(
      (await db.select().from(orgBudgetRequests).where(eq(orgBudgetRequests.id, id)))[0].status,
    ).toBe('pending');
    expect(stepAmount(2, 25)).toBe(1);
    expect(() => stepAmount(1, 25)).toThrow('EXACT_AMOUNT_REQUIRED');
  });
  it('rolls back simulations and consumes actor-bound previews once', async () => {
    const { orgId, a, b, cap } = await setup();
    const edit = { orgId, memberIds: [b.id, a.id], amount: 500, period: 'monthly' as const };
    const first = await editWorkspace(db, owner, edit);
    expect(first.walletDelta).toBe(-1000);
    expect(await db.select().from(memberBudgets)).toHaveLength(0);
    expect(await db.select().from(aicoKeyOutbox)).toHaveLength(0);
    await cap(800);
    await expect(editWorkspace(db, owner, { ...edit, preview: first.preview })).rejects.toThrow(
      'STALE_PREVIEW',
    );
    const { preview } = await editWorkspace(db, owner, edit);
    await expect(editWorkspace(db, owner, { ...edit, amount: 100, preview })).rejects.toThrow(
      'STALE_PREVIEW',
    );
    await editWorkspace(db, owner, { ...edit, preview });
    await editWorkspace(db, owner, { ...edit, preview });
    expect((await model.getById(orgId))?.walletBalanceMicroUsd).toBe(1000);
    expect(await db.select().from(aicoKeyOutbox)).toHaveLength(2);
  });
  it('does not approve expired requests or leak shortages to team admins', async () => {
    const { orgId, appoint, cap } = await setup();
    await cap(5000);
    await appoint();
    const { id } = await requestQuota(db, 'a', { orgId });
    const input = {
      orgId,
      decision: 'approve',
      requestId: id,
      period: 'monthly',
      amount: 3000,
    } as const;
    await expect(decideQuota(db, 'b', input)).rejects.toThrow('ESCALATION_REQUIRED');
    await decideQuota(db, 'b', { orgId, requestId: id, decision: 'escalate' });
    await expect(requestQuota(db, 'a', { orgId })).rejects.toThrow('REQUEST_PENDING');
    await db.update(orgBudgetRequests).set({ expiresAt: new Date(0) });
    await expect(decideQuota(db, owner, input)).rejects.toThrow();
    await expireRequests(db);
    expect((await workspace(orgId, owner)).requests[0].status).toBe('expired');
  });
  it('keeps a legitimate invitation unfunded on cap shortfall but never exceeds seats', async () => {
    const { orgId, teamId, cap } = await setup();
    await cap(50, 1);
    const invite = await model.createInvite({
      orgId,
      role: 'member',
      targetTeamId: teamId,
      invitedByUserId: owner,
      identifierType: 'email',
      identifierValue: 'c@example.com',
      promisedPeriod: 'weekly',
      promisedAmountMicroUsd: 100,
    });
    const accept = () =>
      model.acceptInvite({
        token: invite.token,
        userId: 'c',
        email: 'c@example.com',
        fundingEnabled: true,
      });
    await expect(accept()).rejects.toThrow('TEAM_SEATS_EXCEEDED');
    await cap(50, 2, 1);
    expect((await accept()).funding).toBe('unfunded');
    await expect(accept()).resolves.toMatchObject({ funding: 'unfunded', orgId });
    expect(await db.select().from(orgNotices).where(eq(orgNotices.kind, 'unfunded'))).toHaveLength(
      2,
    );
    expect((await model.getById(orgId))?.walletBalanceMicroUsd).toBe(2000);
    expect(await db.select().from(memberBudgets)).toHaveLength(0);
  });
  it('atomically revokes access and keeps the original generation and epoch on close', async () => {
    const { orgId, member, teamId, target, allocate, appoint } = await setup();
    await appoint();
    const { budget } = await allocate(500);
    await requestQuota(db, 'a', { orgId, rate: 25 });
    await withActor(db, orgId, 'b', [target.memberId], (tx, actor) =>
      removeFromWorkspace(tx, actor, 'b', target),
    );
    await expect(workspace(orgId, 'a')).rejects.toThrow();
    const committed = async () =>
      (await workspace(orgId, owner)).teams.find((t) => t.id === teamId)?.committed;
    expect(await committed()).toBe(500);
    expect((await db.select().from(aicoKeyOutbox))[0]).toMatchObject({
      action: 'reclaim_member',
      payload: { generation: target.generation, budgetId: budget.id },
    });
    expect((await db.select().from(orgBudgetRequests))[0].status).toBe('cancelled');
    await model.reclaimMemberRemainingCredit({
      ...member,
      remainingMicroUsd: 0,
      useLedgerRemaining: true,
      createdByUserId: owner,
    });
    expect((await db.select().from(memberBudgetCycles))[0]).toMatchObject({
      epoch: budget.ledgerEpoch,
      refund: 500,
      generation: target.generation,
    });
    expect(await committed()).toBe(0);
    expect(await model.finalizeMemberRevocation(target.memberId, target.generation + 1)).toBeNull();
    expect((await model.finalizeMemberRevocation(target.memberId, target.generation))?.status).toBe(
      'left',
    );
  });
  it('requires the active owner for transfers, including under stale membership IDs', async () => {
    const { orgId, target, appoint } = await setup();
    await appoint();
    const transfer = (userId: string, generation: number) =>
      withActor(db, orgId, userId, [target.memberId], (tx, actor) =>
        transferOwner(tx, actor, { ...target, generation }),
      );
    await expect(transfer('b', target.generation)).rejects.toThrow();
    await expect(transfer(owner, target.generation + 1)).rejects.toThrow();
    expect(
      await db.select().from(orgAuditLogs).where(eq(orgAuditLogs.action, 'transfer')),
    ).toHaveLength(0);
    await transfer(owner, target.generation);
    await expect(
      model.softDeleteOrganization({ orgId, confirmName: 'first', createdByUserId: owner }),
    ).rejects.toThrow('OWNER_REQUIRED');
    expect((await model.getById(orgId))?.status).toBe('active');
    expect(
      (await db.select().from(organizationMembers).where(eq(organizationMembers.role, 'owner')))[0]
        .id,
    ).toBe(target.memberId);
  });
});

describe.skipIf(process.env.TEST_SERVER_DB !== '1')('PostgreSQL competing transactions', () => {
  it.each(['wallet', 'team'])(
    'allows exactly one complete approval against the same %s ceiling',
    async (ceiling) => {
      const { orgId, teamId, b, cap } = await setup();
      await model.assignMemberToTeam({ orgId, orgMemberId: b.id, teamId, actorUserId: owner });
      const amount = ceiling === 'wallet' ? 1500 : 800;
      await cap(ceiling === 'wallet' ? 4000 : 1200);
      const ids = await Promise.all(['a', 'b'].map((user) => requestQuota(db, user, { orgId })));
      const results = await Promise.allSettled(
        ids.map(({ id }) =>
          decideQuota(db, owner, {
            orgId,
            requestId: id,
            decision: 'approve',
            period: 'monthly',
            amount,
          }),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((await model.getById(orgId))?.walletBalanceMicroUsd).toBe(2000 - amount);
      expect(await db.select().from(orgGrantEvents)).toHaveLength(1);
      expect(
        await db.select().from(orgNotices).where(eq(orgNotices.kind, 'approved')),
      ).toHaveLength(1);
      expect(await db.select().from(aicoKeyOutbox)).toHaveLength(1);
    },
  );
  it('serializes joining and transferring into the last seat', async () => {
    const { orgId, teamId, b, cap } = await setup();
    await cap(1000, 2);
    const invite = await model.createInvite({
      orgId,
      role: 'member',
      targetTeamId: teamId,
      invitedByUserId: owner,
      identifierType: 'email',
      identifierValue: 'c@example.com',
    });
    const results = await Promise.allSettled([
      model.acceptInvite({ token: invite.token, userId: 'c', email: 'c@example.com' }),
      model.assignMemberToTeam({ orgId, orgMemberId: b.id, teamId, actorUserId: owner }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await workspace(orgId, owner)).members.filter((m) => m.teamId === teamId)).toHaveLength(
      2,
    );
  });
});

it('prevents a future allocation or a cap edit from stranding a prepaid renewal', async () => {
  const { orgId, member, cap, allocate } = await setup();
  await allocate(200);
  await cap(500);
  const queue = (amount: number) =>
    model.allocateMemberCredit({
      ...member,
      createdByUserId: owner,
      period: 'weekly',
      periodAmountMicroUsd: amount,
    });
  await expect(queue(600)).rejects.toThrow('TEAM_CAP_EXCEEDED');
  expect((await model.getById(orgId))?.walletBalanceMicroUsd).toBe(1800);
  await queue(500);
  await expect(cap(400, null, 1)).rejects.toThrow('TEAM_CAP_EXCEEDED');
  expect((await model.getMemberBudgetForOrg(member))?.pendingPeriodAmountMicroUsd).toBe(500);
  expect((await model.getById(orgId))?.walletBalanceMicroUsd).toBe(1300);
});
