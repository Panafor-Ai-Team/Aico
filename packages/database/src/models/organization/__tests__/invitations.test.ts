import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../../core/getTestDB';
import { organizationInvites, organizationMembers } from '../../../schemas/aicoOrganization';
import { cleanupAicoTables, seedUsers } from '../../__tests__/aico.phase2.helpers';
import { OrganizationModel } from '../../organization';

const db = await getTestDB();
const model = new OrganizationModel(db);
const owner = 'owner-a';

beforeEach(async () => {
  await cleanupAicoTables(db);
  await seedUsers(
    db,
    [owner, 'owner-b', 'member'].map((id) => ({ email: id + '@example.com', id })),
  );
});
afterEach(async () => cleanupAicoTables(db));

const userId = 'member';
const email = 'member@example.com';
const inviteData = {
  identifierType: 'email',
  identifierValue: email,
  role: 'member',
  invitedByUserId: owner,
} as const;
describe('team invitation lifecycle', () => {
  it('revokes invitations to archived teams and rejects foreign teams', async () => {
    const { id: orgId } = await model.createOrganization({ name: 'A', ownerUserId: owner });
    const foreign = await model.createOrganization({ name: 'B', ownerUserId: 'owner-b' });
    const { id: teamId } = await model.createTeam({ orgId, name: 'Team' });
    const data = { ...inviteData, orgId, targetTeamId: teamId };
    await expect(
      model.createInvite({ ...data, targetTeamId: (await model.getDefaultTeam(foreign.id))!.id }),
    ).rejects.toThrow('TEAM_NOT_FOUND');
    const { token } = await model.createInvite(data);
    await model.deleteTeam({
      actorUserId: owner,
      orgId,
      teamId,
      destinationTeamId: (await model.getDefaultTeam(orgId))!.id,
    });
    expect((await model.getInviteByToken(token))?.status).toBe('revoked');
    await expect(model.acceptInvite({ email, userId, token })).rejects.toThrow(
      'INVITE_NOT_PENDING',
    );
    await expect(model.createInvite(data)).rejects.toThrow('TEAM_NOT_FOUND');
  });
  it('rejects a demoted inviter and leaves the invitation untouched', async () => {
    const { id: orgId } = await model.createOrganization({ name: 'A', ownerUserId: owner });
    const admin = await model.assignManager({ orgId, userId: 'owner-b', role: 'admin' });
    const { token } = await model.createInvite({
      ...inviteData,
      orgId,
      invitedByUserId: admin.userId,
    });
    await db
      .update(organizationMembers)
      .set({ role: 'member' })
      .where(eq(organizationMembers.id, admin.id));
    await expect(model.acceptInvite({ email, userId, token })).rejects.toThrow(
      'INVITER_NO_LONGER_AUTHORIZED',
    );
    expect((await model.getInviteByToken(token))?.status).toBe('pending');
  });
  it('starts a new generation on rejoin and never promotes an active member via invite', async () => {
    const { id: orgId } = await model.createOrganization({ name: 'A', ownerUserId: owner });
    const old = await model.assignManager({ orgId, userId, role: 'admin' });
    await db
      .update(organizationMembers)
      .set({ status: 'left' })
      .where(eq(organizationMembers.id, old.id));
    const team = await model.createTeam({ orgId, name: 'New' });
    const { token } = await model.createInvite({ ...inviteData, orgId, targetTeamId: team.id });
    const { member } = await model.acceptInvite({ email, userId, token });
    expect(member).toMatchObject({ id: old.id, membershipGeneration: 2, role: 'member' });
    const again = await model.createInvite({ ...inviteData, orgId, role: 'admin' });
    expect((await model.acceptInvite({ email, userId, token: again.token })).member).toEqual(
      member,
    );
    expect((await model.getMemberTeam(member.id))?.id).toBe(team.id);
  });
});

it('replays concurrent claims and serializes a team move with archive', async () => {
  const { id: orgId } = await model.createOrganization({ name: 'A', ownerUserId: owner });
  const { token } = await model.createInvite({ ...inviteData, orgId });
  const claims = await Promise.all(
    Array.from({ length: 8 }, () => model.acceptInvite({ userId, email, token })),
  );
  const { member } = claims[0];
  expect(claims).toEqual(Array.from({ length: 8 }, () => claims[0]));
  expect(await model.listMembers(orgId)).toHaveLength(2);
  const { id: teamId } = await model.createTeam({ orgId, name: 'Moved' });
  const destinationTeamId = (await model.getDefaultTeam(orgId))!.id;
  const input = { orgId, actorUserId: owner, teamId };
  const [archive, move] = await Promise.allSettled([
    model.deleteTeam({ ...input, destinationTeamId }),
    model.assignMemberToTeam({ ...input, orgMemberId: member.id }),
  ]);
  expect(archive.status).toBe('fulfilled');
  if (move.status === 'rejected') expect(move.reason.message).toBe('TEAM_NOT_FOUND');
  expect((await model.getMemberTeam(member.id))?.id).toBe(destinationTeamId);
});

it.each(['funded', 'unfunded'] as const)(
  'persists the %s result without granting credit twice',
  async (funding) => {
    const { id: orgId } = await model.createOrganization({ name: 'A', ownerUserId: owner });
    if (funding === 'funded')
      await model.addManualCredit({ orgId, amountToman: 500, amountMicroUsd: 1000 });
    const { token } = await model.createInvite({
      ...inviteData,
      orgId,
      promisedAmountMicroUsd: 100,
      promisedPeriod: 'daily',
    });
    const input = { userId, email, token, fundingEnabled: true };
    const claims = await Promise.all(Array.from({ length: 4 }, () => model.acceptInvite(input)));
    expect(claims[0].funding).toBe(funding);
    expect(claims).toEqual(Array.from({ length: 4 }, () => claims[0]));
    expect(await model.acceptInvite({ ...input, fundingEnabled: false })).toEqual(claims[0]);
    expect((await model.getById(orgId))?.walletBalanceMicroUsd).toBe(
      funding === 'funded' ? 900 : 0,
    );
  },
);

it('rejects replay after the original membership generation ends', async () => {
  const { id: orgId } = await model.createOrganization({ name: 'A', ownerUserId: owner });
  const { token } = await model.createInvite({ ...inviteData, orgId });
  const { member } = await model.acceptInvite({ email, userId, token });
  await db
    .update(organizationMembers)
    .set({ status: 'left' })
    .where(eq(organizationMembers.id, member.id));
  await expect(model.acceptInvite({ email, userId, token })).rejects.toThrow('INVITE_NOT_PENDING');

  const next = await model.createInvite({ ...inviteData, orgId });
  const rejoined = await model.acceptInvite({ email, userId, token: next.token });
  expect(rejoined.member.membershipGeneration).toBe(member.membershipGeneration + 1);
  await expect(model.acceptInvite({ email, userId, token })).rejects.toThrow('INVITE_NOT_PENDING');
});

it('rejects replay for legacy acceptances without a recorded generation', async () => {
  const { id: orgId } = await model.createOrganization({ name: 'A', ownerUserId: owner });
  const { id, token } = await model.createInvite({ ...inviteData, orgId });
  await model.acceptInvite({ email, userId, token });
  await db
    .update(organizationInvites)
    .set({ acceptedMembershipGeneration: null })
    .where(eq(organizationInvites.id, id));
  await expect(model.acceptInvite({ email, userId, token })).rejects.toThrow('INVITE_NOT_PENDING');
});
