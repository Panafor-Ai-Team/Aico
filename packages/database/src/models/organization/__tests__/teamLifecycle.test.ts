import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../../core/getTestDB';
import {
  modelAccessRules,
  organizations,
  organizationTeamMembers,
  organizationTeams,
} from '../../../schemas/aicoOrganization';
import { cleanupAicoTables, seedUsers } from '../../__tests__/aico.phase2.helpers';
import { OrganizationModel } from '../../organization';
import { previewMissingTeamLinks, repairMissingTeamLinks } from '../teamRepair';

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

describe('archive organization teams', () => {
  it('retains history and source rules, transfers the member and preserves the grant', async () => {
    const org = await model.createOrganization({ name: 'A', ownerUserId: owner });
    const orgId = org.id;
    const member = await model.assignManager({ orgId, role: 'member', userId: 'member' });
    expect((await model.getMemberTeam(member.id))?.isDefault).toBe(true);
    const source = await model.createTeam({ name: 'Source', orgId });
    const destination = await model.createTeam({ name: 'Destination', orgId });
    const target = { orgId, teamId: source.id };
    await model.setTeamModelAccess({ ...target, modelIds: ['source-only'] });
    await model.setTeamModelAccess({
      orgId,
      teamId: destination.id,
      modelIds: ['destination-only'],
    });
    const link = eq(organizationTeamMembers.orgMemberId, member.id);
    const resetTime = () =>
      db
        .update(organizationTeamMembers)
        .set({ createdAt: new Date(0) })
        .where(link);
    const assignedAt = async () =>
      (await db.query.organizationTeamMembers.findFirst({ where: link }))!.createdAt;
    await resetTime();
    await model.assignMemberToTeam({ actorUserId: owner, ...target, orgMemberId: member.id });
    expect(await assignedAt()).not.toEqual(new Date(0));
    await resetTime();
    await model.assignMemberToTeam({ actorUserId: owner, ...target, orgMemberId: member.id });
    expect(await assignedAt()).toEqual(new Date(0));
    await model.addManualCredit({ orgId, amountToman: 500, amountMicroUsd: 1000 });
    await model.allocateMemberCredit({
      orgId,
      orgMemberId: member.id,
      createdByUserId: owner,
      period: 'daily',
      periodAmountMicroUsd: 100,
    });
    const before = await model.getMemberBudget(member.id);
    await model.deleteTeam({ ...target, destinationTeamId: destination.id, actorUserId: owner });
    expect(
      (await db.query.organizationTeams.findFirst({ where: eq(organizationTeams.id, source.id) }))
        ?.archivedAt,
    ).toBeInstanceOf(Date);
    expect(
      (await db.select().from(modelAccessRules).where(eq(modelAccessRules.teamId, source.id))).map(
        (r) => r.modelId,
      ),
    ).toEqual(['source-only']);
    expect(await model.getTeamModelAccess(source.id)).toEqual([]);
    expect((await model.listTeams(orgId)).map((r) => r.id)).not.toContain(source.id);
    expect((await model.getMemberTeam(member.id))?.id).toBe(destination.id);
    expect(await assignedAt()).not.toEqual(new Date(0));
    expect(await model.getAllowedModelsForMember(member.id)).toEqual(['destination-only']);
    expect(await model.getMemberBudget(member.id)).toEqual(before);
    expect((await model.getById(orgId))?.walletBalanceMicroUsd).toBe(900);
    await expect(
      model.assignMemberToTeam({ actorUserId: owner, ...target, orgMemberId: member.id }),
    ).rejects.toThrow('TEAM_NOT_FOUND');
    await expect(model.setTeamModelAccess({ ...target, modelIds: [] })).rejects.toThrow(
      'TEAM_NOT_FOUND',
    );
    expect((await model.createTeam({ orgId, name: 'Source' })).slug).not.toBe(source.slug);
  });

  it('rolls back a legacy hard delete of an archived team including its rules', async () => {
    const { id: orgId } = await model.createOrganization({ name: 'A', ownerUserId: owner });
    const { id: teamId } = await model.createTeam({ name: 'Source', orgId });
    const destination = await model.getDefaultTeam(orgId);
    await model.setTeamModelAccess({ orgId, teamId, modelIds: ['preserved'] });
    await model.deleteTeam({
      actorUserId: owner,
      destinationTeamId: destination!.id,
      orgId,
      teamId,
    });

    const team = eq(organizationTeams.id, teamId);
    const rules = eq(modelAccessRules.teamId, teamId);
    // The pre-archive server removes rules before deleting the team in one transaction.
    await expect(
      db.transaction(async (tx) => {
        await tx.delete(modelAccessRules).where(rules);
        await tx.delete(organizationTeams).where(team);
      }),
    ).rejects.toMatchObject({ cause: { code: '23503', message: 'ARCHIVED_TEAM_PROTECTED' } });
    expect(await db.query.organizationTeams.findFirst({ where: team })).toMatchObject({
      archivedAt: expect.any(Date),
    });
    expect(await db.select().from(modelAccessRules).where(rules)).toMatchObject([
      { modelId: 'preserved' },
    ]);

    // Preserve the existing parent FK cascade on full organization erasure.
    await db.delete(organizations).where(eq(organizations.id, orgId));
    expect(await db.select().from(organizationTeams).where(team)).toHaveLength(0);
    expect(await db.select().from(modelAccessRules).where(rules)).toHaveLength(0);
  });

  it('aborts on missing, self, foreign or unauthorized destinations without moving members', async () => {
    const org = await model.createOrganization({ name: 'A', ownerUserId: owner });
    const foreign = await model.createOrganization({ name: 'B', ownerUserId: 'owner-b' });
    const orgId = org.id;
    const team = await model.createTeam({ name: 'A group', orgId });
    const [member] = await model.listMembers(orgId);
    await model.assignMemberToTeam({
      actorUserId: owner,
      orgId,
      orgMemberId: member.id,
      teamId: team.id,
    });
    const input = { orgId, teamId: team.id, actorUserId: owner };
    for (const destinationTeamId of [
      'bad',
      team.id,
      (await model.getDefaultTeam(foreign.id))!.id,
    ]) {
      await expect(model.deleteTeam({ ...input, destinationTeamId })).rejects.toThrow();
    }
    await expect(
      model.deleteTeam({
        ...input,
        actorUserId: 'owner-b',
        destinationTeamId: (await model.getDefaultTeam(orgId))!.id,
      }),
    ).rejects.toThrow();
    expect((await model.getMemberTeam(member.id))?.id).toBe(team.id);
    expect(await model.listTeams(orgId)).toHaveLength(2);
  });
});

it('repairs only unambiguous links, checks revisions, and is empty on a second run', async () => {
  const { id: orgId } = await model.createOrganization({ name: 'A', ownerUserId: owner });
  const member = await model.assignManager({ orgId, userId: 'member', role: 'member' });
  await db
    .delete(organizationTeamMembers)
    .where(eq(organizationTeamMembers.orgMemberId, member.id));
  const preview = await previewMissingTeamLinks(db, orgId);
  expect(preview).toHaveLength(1);
  await expect(repairMissingTeamLinks(db, orgId, 'member', preview)).rejects.toThrow(
    'ORG_OWNER_REQUIRED',
  );
  await expect(
    repairMissingTeamLinks(db, orgId, owner, [{ ...preview[0], generation: 9 }]),
  ).rejects.toThrow('STALE_TEAM_REPAIR');
  expect(await model.getMemberTeam(member.id)).toBeNull();
  expect(await repairMissingTeamLinks(db, orgId, owner, preview)).toBe(1);
  expect(await previewMissingTeamLinks(db, orgId)).toEqual([]);
  expect(await repairMissingTeamLinks(db, orgId, owner, [])).toBe(0);
  await db
    .delete(organizationTeamMembers)
    .where(eq(organizationTeamMembers.orgMemberId, member.id));
  await model.createTeam({ orgId, name: 'Other' });
  expect(await previewMissingTeamLinks(db, orgId)).toEqual([]);
});
