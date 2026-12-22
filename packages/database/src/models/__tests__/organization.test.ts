import { DEFAULT_MODEL, isCvcModelId } from '@lobechat/business-const';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../core/getTestDB';
import {
  modelAccessRules,
  organizationInvites,
  organizationMembers,
  organizations,
  organizationTeamMembers,
  organizationTeams,
  platformAdmins,
  platformTrialConfig,
  trialAbuseBlocklist,
  usageLogs,
  userTrials,
  userWallets,
  walletTransactions,
} from '../../schemas/aicoOrganization';
import { users } from '../../schemas/user';
import type { LobeChatDatabase } from '../../type';
import { migrateTeamModelDefaults } from '../../utils/teamModelDefaults';
import { AicoBillingModel, fingerprintPhone } from '../aicoBilling';
import { DEFAULT_TEAM_MODEL_IDS, DEFAULT_TEAM_NAME, OrganizationModel } from '../organization';

const serverDB: LobeChatDatabase = await getTestDB();
const orgModel = new OrganizationModel(serverDB);
const billingModel = new AicoBillingModel(serverDB);

const ownerId = 'aico-org-owner';
const adminId = 'aico-org-admin';
const memberId = 'aico-org-member';

beforeEach(async () => {
  await serverDB.delete(trialAbuseBlocklist);
  await serverDB.delete(userTrials);
  await serverDB.delete(platformTrialConfig);
  await serverDB.delete(usageLogs);
  await serverDB.delete(userWallets);
  await serverDB.delete(walletTransactions);
  await serverDB.delete(modelAccessRules);
  await serverDB.delete(organizationTeamMembers);
  await serverDB.delete(organizationTeams);
  await serverDB.delete(organizationInvites);
  await serverDB.delete(organizationMembers);
  await serverDB.delete(organizations);
  await serverDB.delete(platformAdmins);
  await serverDB.delete(users);
  await serverDB.insert(users).values([
    { email: 'owner@example.com', id: ownerId },
    { email: 'admin@example.com', id: adminId },
    { email: 'member@example.com', id: memberId, phone: '+989121234567' },
  ]);
});

afterEach(async () => {
  await serverDB.delete(trialAbuseBlocklist);
  await serverDB.delete(userTrials);
  await serverDB.delete(platformTrialConfig);
  await serverDB.delete(usageLogs);
  await serverDB.delete(userWallets);
  await serverDB.delete(walletTransactions);
  await serverDB.delete(modelAccessRules);
  await serverDB.delete(organizationTeamMembers);
  await serverDB.delete(organizationTeams);
  await serverDB.delete(organizationInvites);
  await serverDB.delete(organizationMembers);
  await serverDB.delete(organizations);
  await serverDB.delete(platformAdmins);
  await serverDB.delete(users);
});

describe('OrganizationModel', () => {
  it('creates org with owner membership and default Unspecified team', async () => {
    const org = await orgModel.createOrganization({ name: 'Acme Co', ownerUserId: ownerId });
    expect(org.slug).toBeTruthy();
    expect(org.ownerUserId).toBe(ownerId);

    const role = await orgModel.getMemberRole(ownerId, org.id);
    expect(role).toBe('owner');

    const teams = await orgModel.listTeams(org.id);
    expect(teams).toHaveLength(1);
    expect(teams[0].name).toBe(DEFAULT_TEAM_NAME);
    expect(teams[0].isDefault).toBe(true);

    const members = await orgModel.listMembers(org.id);
    const team = await orgModel.getMemberTeam(members[0].id);
    expect(team?.id).toBe(teams[0].id);

    const allowed = await orgModel.getAllowedModelsForMember(members[0].id);
    expect(allowed?.slice().sort()).toEqual([...DEFAULT_TEAM_MODEL_IDS].sort());
  });

  it('getMemberByUser returns the active membership row', async () => {
    const org = await orgModel.createOrganization({ name: 'Lookup Org', ownerUserId: ownerId });
    const members = await orgModel.listMembers(org.id);

    const me = await orgModel.getMemberByUser({ orgId: org.id, userId: ownerId });
    expect(me?.id).toBe(members[0].id);
    expect(me?.status).toBe('active');
    expect(
      await orgModel.getMemberByUser({ orgId: org.id, userId: 'no-such-user' }),
    ).toBeUndefined();
  });

  it('getAllowedModelsForMember denies (null) when the member has no team', async () => {
    const org = await orgModel.createOrganization({ name: 'No Team Org', ownerUserId: ownerId });
    const members = await orgModel.listMembers(org.id);

    // Unlink the member from their team: "no team" must deny, not grant all models.
    await serverDB
      .delete(organizationTeamMembers)
      .where(eq(organizationTeamMembers.orgMemberId, members[0].id));

    expect(await orgModel.getAllowedModelsForMember(members[0].id)).toBeNull();
  });

  it('getAllowedModelsForMember returns an empty allow-list for a team with no rules', async () => {
    const org = await orgModel.createOrganization({ name: 'Empty Team Org', ownerUserId: ownerId });
    const members = await orgModel.listMembers(org.id);
    const team = await orgModel.getMemberTeam(members[0].id);
    expect(team).not.toBeNull();

    await orgModel.setTeamModelAccess({ modelIds: [], orgId: org.id, teamId: team!.id });

    // A team with no rules is an empty allow-list, distinct from "no team" (null).
    expect(await orgModel.getAllowedModelsForMember(members[0].id)).toEqual([]);
  });

  it('platform admin helpers', async () => {
    expect(await orgModel.isPlatformAdmin(ownerId)).toBe(false);
    await orgModel.addPlatformAdmin(ownerId);
    expect(await orgModel.isPlatformAdmin(ownerId)).toBe(true);
  });

  it('hides expired pending invites', async () => {
    const org = await orgModel.createOrganization({ name: 'Invite Org', ownerUserId: ownerId });
    const invite = await orgModel.createInvite({
      identifierType: 'email',
      identifierValue: 'member@example.com',
      invitedByUserId: ownerId,
      orgId: org.id,
      role: 'member',
    });

    expect(await orgModel.listPendingInvites(org.id)).toHaveLength(1);
    await serverDB
      .update(organizationInvites)
      .set({ expiresAt: new Date(0) })
      .where(eq(organizationInvites.id, invite.id));
    expect(await orgModel.listPendingInvites(org.id)).toHaveLength(0);
  });
  it('invite + accept by email attaches default team', async () => {
    const org = await orgModel.createOrganization({ name: 'Invite Org', ownerUserId: ownerId });
    const invite = await orgModel.createInvite({
      identifierType: 'email',
      identifierValue: 'member@example.com',
      invitedByUserId: ownerId,
      orgId: org.id,
      role: 'member',
    });

    const result = await orgModel.acceptInvite({
      email: 'member@example.com',
      token: invite.token,
      userId: memberId,
    });

    expect(result.orgId).toBe(org.id);
    expect(result.member.status).toBe('active');
    expect(await orgModel.getMemberRole(memberId, org.id)).toBe('member');

    const team = await orgModel.getMemberTeam(result.member.id);
    expect(team?.isDefault).toBe(true);
  });

  it('rejects invite identifier mismatch', async () => {
    const org = await orgModel.createOrganization({ name: 'Mismatch Org', ownerUserId: ownerId });
    const invite = await orgModel.createInvite({
      identifierType: 'email',
      identifierValue: 'member@example.com',
      invitedByUserId: ownerId,
      orgId: org.id,
      role: 'member',
    });

    await expect(
      orgModel.acceptInvite({
        email: 'wrong@example.com',
        token: invite.token,
        userId: memberId,
      }),
    ).rejects.toThrow('INVITE_IDENTIFIER_MISMATCH');
  });

  it('assignManager and manual credit with USD', async () => {
    const org = await orgModel.createOrganization({ name: 'Credit Org', ownerUserId: ownerId });
    await orgModel.assignManager({ orgId: org.id, role: 'admin', userId: adminId });
    expect(await orgModel.getMemberRole(adminId, org.id)).toBe('admin');

    const { organization, transaction } = await orgModel.addManualCredit({
      amountMicroUsd: 10_000_000,
      amountToman: 50_000,
      createdByUserId: ownerId,
      description: 'test credit',
      fxRateTomanPerUsd: 5000,
      orgId: org.id,
    });
    expect(transaction.type).toBe('manual_credit');
    expect(organization.walletBalanceToman).toBe(50_000);
    expect(Number(organization.walletBalanceMicroUsd)).toBe(10_000_000);
  });

  it('allocates member credit from org wallet without over-allocating', async () => {
    const org = await orgModel.createOrganization({ name: 'Alloc Org', ownerUserId: ownerId });
    await orgModel.addManualCredit({
      amountMicroUsd: 20_000_000,
      amountToman: 100_000,
      createdByUserId: ownerId,
      fxRateTomanPerUsd: 5000,
      orgId: org.id,
    });

    const invite = await orgModel.createInvite({
      identifierType: 'email',
      identifierValue: 'member@example.com',
      invitedByUserId: ownerId,
      orgId: org.id,
      role: 'member',
    });
    const { member } = await orgModel.acceptInvite({
      email: 'member@example.com',
      token: invite.token,
      userId: memberId,
    });

    const { budget, organization } = await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: member.id,
      period: 'daily',
      periodAmountMicroUsd: 10_000_000,
    });
    expect(Number(budget.periodAmountMicroUsd)).toBe(10_000_000);
    expect(Number(organization.walletBalanceMicroUsd)).toBe(10_000_000);

    await expect(
      orgModel.allocateMemberCredit({
        createdByUserId: ownerId,
        orgId: org.id,
        orgMemberId: member.id,
        period: 'daily',
        // set-cap delta = $20 but only $10 remains in org wallet
        periodAmountMicroUsd: 30_000_000,
      }),
    ).rejects.toThrow('INSUFFICIENT_ORG_BALANCE');
  });

  it('grants a usable CVC chat model to a new default team', async () => {
    const org = await orgModel.createOrganization({ name: 'Models', ownerUserId: ownerId });
    const [member] = await orgModel.listMembers(org.id);
    const ids = await orgModel.getAllowedModelsForMember(member.id);
    expect(ids).toContain(DEFAULT_MODEL);
    expect(ids?.every(isCvcModelId)).toBe(true);
  });

  it('upgrades only intact historical default grants and preserves an explicit opt-out', async () => {
    const org = await orgModel.createOrganization({ name: 'Legacy', ownerUserId: ownerId });
    const [member] = await orgModel.listMembers(org.id);
    const [team] = await orgModel.listTeams(org.id);
    const target = { orgId: org.id, teamId: team.id };
    const legacy = [
      'openai/gpt-4o-mini',
      'google/gemini-2.0-flash-001',
      'deepseek/deepseek-chat-v3-0324',
    ];
    for (const modelIds of [legacy, ['openrouter/auto', ...legacy]]) {
      await orgModel.setTeamModelAccess({ ...target, modelIds });
      expect(await orgModel.getTeamModelIds(team)).toEqual([DEFAULT_MODEL]);
      expect(await orgModel.getAllowedModelsForMember(member.id)).toEqual([DEFAULT_MODEL]);
      await orgModel.setTeamModelEnabled({ ...target, enabled: false, modelId: DEFAULT_MODEL });
      expect(await orgModel.getAllowedModelsForMember(member.id)).toEqual([]);
    }
    const custom = [...legacy, 'kling-video-v3'];
    await orgModel.setTeamModelAccess({ ...target, modelIds: custom });
    expect((await orgModel.getAllowedModelsForMember(member.id))?.sort()).toEqual(custom.sort());
    const other = await orgModel.createTeam({ name: 'Custom', orgId: org.id });
    await orgModel.setTeamModelAccess({ ...target, modelIds: legacy, teamId: other.id });
    await orgModel.assignMemberToTeam({
      actorUserId: ownerId,
      orgId: org.id,
      orgMemberId: member.id,
      teamId: other.id,
    });
    expect((await orgModel.getAllowedModelsForMember(member.id))?.sort()).toEqual(legacy.sort());
  });

  it('previews and persists legacy default grants once without changing other teams', async () => {
    const legacy = [
      'openai/gpt-4o-mini',
      'google/gemini-2.0-flash-001',
      'deepseek/deepseek-chat-v3-0324',
    ];
    const custom = [...legacy, 'kling-video-v3'];
    const cases = [legacy, [...legacy, 'openrouter/auto'], [], custom];
    const teams = [];
    for (const [i, modelIds] of cases.entries()) {
      const ownerUserId = 'legacy-team-owner-' + i;
      await serverDB.insert(users).values({ email: ownerUserId + '@example.com', id: ownerUserId });
      const org = await orgModel.createOrganization({ name: 'Legacy ' + i, ownerUserId });
      const [team] = await orgModel.listTeams(org.id);
      teams.push(team);
      await orgModel.setTeamModelAccess({ modelIds, orgId: org.id, teamId: team.id });
    }
    const other = await orgModel.createTeam({ name: 'Custom', orgId: teams[0].orgId });
    await orgModel.setTeamModelAccess({ modelIds: legacy, orgId: other.orgId, teamId: other.id });
    const grants = async (id: string) =>
      (await orgModel.getTeamModelAccess(id)).map((rule) => rule.modelId).sort();
    expect(await migrateTeamModelDefaults(serverDB, { batchSize: 2 })).toEqual({
      matched: 2,
      scanned: 4,
    });
    expect(await grants(teams[0].id)).toEqual([...legacy].sort());
    expect(await migrateTeamModelDefaults(serverDB, { apply: true, batchSize: 2 })).toEqual({
      matched: 2,
      scanned: 4,
    });
    expect(await grants(teams[0].id)).toEqual(['glm-5.3-flash']);
    expect(await grants(teams[1].id)).toEqual(['glm-5.3-flash']);
    expect(await grants(teams[2].id)).toEqual([]);
    expect(await grants(teams[3].id)).toEqual([...custom].sort());
    expect(await grants(other.id)).toEqual([...legacy].sort());
    expect(await migrateTeamModelDefaults(serverDB, { apply: true })).toEqual({
      matched: 0,
      scanned: 4,
    });
  });

  it('sets team model access allow-list', async () => {
    const org = await orgModel.createOrganization({ name: 'Models Org', ownerUserId: ownerId });
    const teams = await orgModel.listTeams(org.id);
    await orgModel.setTeamModelAccess({
      modelIds: ['openai/gpt-4o', 'anthropic/claude-3.5-sonnet'],
      orgId: org.id,
      teamId: teams[0].id,
    });
    const rules = await orgModel.getTeamModelAccess(teams[0].id);
    expect(rules.map((r) => r.modelId).sort()).toEqual([
      'anthropic/claude-3.5-sonnet',
      'openai/gpt-4o',
    ]);
  });

  it('switches a single team model on and off without touching the others', async () => {
    const org = await orgModel.createOrganization({ name: 'Switch Org', ownerUserId: ownerId });
    const teams = await orgModel.listTeams(org.id);
    const teamId = teams[0].id;
    await orgModel.setTeamModelAccess({ modelIds: ['glm-5.3'], orgId: org.id, teamId });

    // Switching on twice must not grant it twice.
    await orgModel.setTeamModelEnabled({
      enabled: true,
      modelId: 'gpt-image-2',
      orgId: org.id,
      teamId,
    });
    await orgModel.setTeamModelEnabled({
      enabled: true,
      modelId: 'gpt-image-2',
      orgId: org.id,
      teamId,
    });
    let ids = (await orgModel.getTeamModelAccess(teamId)).map((r) => r.modelId).sort();
    expect(ids).toEqual(['glm-5.3', 'gpt-image-2']);

    await orgModel.setTeamModelEnabled({
      enabled: false,
      modelId: 'glm-5.3',
      orgId: org.id,
      teamId,
    });
    ids = (await orgModel.getTeamModelAccess(teamId)).map((r) => r.modelId);
    expect(ids).toEqual(['gpt-image-2']);
  });

  it('refuses to switch models for a team outside the organization', async () => {
    const org = await orgModel.createOrganization({ name: 'Home Org', ownerUserId: ownerId });
    const other = await orgModel.createOrganization({ name: 'Other Org', ownerUserId: adminId });
    const otherTeam = (await orgModel.listTeams(other.id))[0];

    await expect(
      orgModel.setTeamModelEnabled({
        enabled: true,
        modelId: 'gpt-image-2',
        orgId: org.id,
        teamId: otherTeam.id,
      }),
    ).rejects.toThrow('TEAM_NOT_FOUND');
  });

  it('cannot demote last owner', async () => {
    const org = await orgModel.createOrganization({ name: 'Owner Org', ownerUserId: ownerId });
    const members = await orgModel.listMembers(org.id);
    const ownerMember = members.find((m) => m.role === 'owner')!;

    await expect(
      orgModel.updateMemberRole({ memberId: ownerMember.id, orgId: org.id, role: 'admin' }),
    ).rejects.toThrow('Cannot demote the last owner');
  });

  it('transfers ownership atomically via updateMemberRole (AUTHZ-001)', async () => {
    const org = await orgModel.createOrganization({ name: 'Transfer Org', ownerUserId: ownerId });
    await orgModel.assignManager({ orgId: org.id, role: 'admin', userId: adminId });
    await orgModel.assignManager({ orgId: org.id, role: 'member', userId: memberId });

    const members = await orgModel.listMembers(org.id);
    const memberRow = members.find((m) => m.userId === memberId)!;

    const updated = await orgModel.updateMemberRole({
      memberId: memberRow.id,
      orgId: org.id,
      role: 'owner',
    });
    expect(updated?.role).toBe('owner');

    const after = await orgModel.listMembers(org.id);
    expect(after.find((m) => m.userId === memberId)?.role).toBe('owner');
    expect(after.find((m) => m.userId === ownerId)?.role).toBe('admin');

    const orgRow = await orgModel.getById(org.id);
    expect(orgRow?.ownerUserId).toBe(memberId);

    // Cannot demote the sole remaining owner.
    await expect(
      orgModel.updateMemberRole({ memberId: memberRow.id, orgId: org.id, role: 'admin' }),
    ).rejects.toThrow('Cannot demote the last owner');
  });
});

describe('AicoBillingModel', () => {
  it('manual credit credits user wallet', async () => {
    const { wallet, transaction } = await billingModel.manualCreditUser({
      amountMicroUsd: 20_000_000,
      amountToman: 100_000,
      createdByUserId: ownerId,
      fxRateTomanPerUsd: 5000,
      userId: ownerId,
    });
    expect(transaction.type).toBe('manual_credit');
    expect(wallet.balanceToman).toBe(100_000);
    expect(Number(wallet.balanceMicroUsd)).toBe(20_000_000);
  });

  it('activates trial once per user/phone and blocks abuse fingerprints', async () => {
    await billingModel.updateTrialConfig({
      enabled: true,
      trialBudgetMicroUsd: 1_000_000,
      updatedByUserId: ownerId,
    });

    const trial = await billingModel.activateTrial({
      phone: '+989121234567',
      userId: memberId,
    });
    expect(trial.status).toBe('active');
    expect(trial.phoneFingerprint).toBe(fingerprintPhone('+989121234567'));

    await expect(
      billingModel.activateTrial({ phone: '+989121234567', userId: ownerId }),
    ).rejects.toThrow('TRIAL_PHONE_ALREADY_USED');

    await billingModel.addAbuseBlocklist({ phone: '+989999999999', reason: 'account_delete' });
    await expect(
      billingModel.activateTrial({ phone: '+989999999999', userId: adminId }),
    ).rejects.toThrow('TRIAL_PHONE_BLOCKED');
  });

  it('getTransactionHistory returns org ledger rows inside the date range', async () => {
    const org = await orgModel.createOrganization({ name: 'History Org', ownerUserId: ownerId });
    await orgModel.addManualCredit({
      amountMicroUsd: 10_000_000,
      amountToman: 50_000,
      createdByUserId: ownerId,
      description: 'pilot credit',
      fxRateTomanPerUsd: 5000,
      orgId: org.id,
      type: 'manual_credit',
    });

    const today = new Date().toISOString().slice(0, 10);
    const rows = await orgModel.getTransactionHistory({
      from: today,
      orgId: org.id,
      to: today,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.type).toBe('manual_credit');
    expect(rows[0]?.amountToman).toBe(50_000);
    expect(rows[0]?.amountMicroUsd).toBe(10_000_000);

    const empty = await orgModel.getTransactionHistory({
      from: '2020-01-01',
      orgId: org.id,
      to: '2020-01-02',
    });
    expect(empty).toHaveLength(0);
  });

  it('getOrgUsageChart and getMemberUsageChart bucket usage by UTC day', async () => {
    const org = await orgModel.createOrganization({ name: 'Chart Org', ownerUserId: ownerId });
    const members = await orgModel.listMembers(org.id);
    const ownerMember = members.find((m) => m.userId === ownerId)!;

    await billingModel.recordUsage({
      billingSource: 'organization',
      completionTokens: 20,
      costMicroUsd: 1_500_000,
      modelId: 'openai/gpt-4o',
      orgId: org.id,
      orgMemberId: ownerMember.id,
      promptTokens: 10,
      totalTokens: 30,
      userId: ownerId,
    });

    const day = new Date().toISOString().slice(0, 10);
    const orgChart = await orgModel.getOrgUsageChart({ from: day, orgId: org.id, to: day });
    expect(orgChart).toHaveLength(1);
    expect(orgChart[0]).toMatchObject({
      costMicroUsd: 1_500_000,
      date: day,
      totalTokens: 30,
    });

    const memberChart = await orgModel.getMemberUsageChart({
      from: day,
      orgId: org.id,
      orgMemberId: ownerMember.id,
      to: day,
    });
    expect(memberChart[0]?.costMicroUsd).toBe(1_500_000);

    await expect(
      orgModel.getMemberUsageChart({
        from: day,
        orgId: org.id,
        orgMemberId: 'missing-member',
        to: day,
      }),
    ).rejects.toThrow('MEMBER_NOT_FOUND');
  });

  it('softDeleteOrganization tombstones org, frees members, and rejects bad preconditions', async () => {
    const org = await orgModel.createOrganization({ name: 'Doomed Co', ownerUserId: ownerId });
    const invite = await orgModel.createInvite({
      identifierType: 'email',
      identifierValue: 'member@example.com',
      invitedByUserId: ownerId,
      orgId: org.id,
      role: 'member',
    });

    await expect(
      orgModel.softDeleteOrganization({ confirmName: 'Wrong Name', orgId: org.id }),
    ).rejects.toThrow('ORG_NAME_MISMATCH');

    // A remaining balance is forfeited, not a reason to refuse deletion.
    await serverDB
      .update(organizations)
      .set({ walletBalanceMicroUsd: 1_000_000, walletBalanceToman: 25_000 })
      .where(eq(organizations.id, org.id));

    const result = await orgModel.softDeleteOrganization({
      confirmName: 'Doomed Co',
      createdByUserId: ownerId,
      orgId: org.id,
    });
    expect(result.organization.status).toBe('deleted');
    expect(result.organization.slug).toContain('-deleted-');
    expect(Number(result.organization.walletBalanceMicroUsd)).toBe(0);
    expect(Number(result.organization.walletBalanceToman)).toBe(0);

    const forfeiture = await serverDB.query.walletTransactions.findFirst({
      where: eq(walletTransactions.orgId, org.id),
    });
    expect(forfeiture).toMatchObject({
      amountMicroUsd: -1_000_000,
      amountToman: -25_000,
      balanceAfterMicroUsd: 0,
      balanceAfterToman: 0,
      balanceBeforeMicroUsd: 1_000_000,
      balanceBeforeToman: 25_000,
      createdByUserId: ownerId,
      type: 'adjustment',
    });

    const members = await orgModel.listMembers(org.id);
    expect(members.every((m) => m.status === 'left')).toBe(true);

    const pending = await orgModel.listPendingInvites(org.id);
    expect(pending.find((i) => i.id === invite.id)).toBeUndefined();

    const mine = await orgModel.listForUser(ownerId, { includeSuspended: true });
    expect(mine.find((o) => o.id === org.id)).toBeUndefined();

    // Owner can create a new org after leaving the deleted one
    const next = await orgModel.createOrganization({ name: 'Phoenix Co', ownerUserId: ownerId });
    expect(next.id).not.toBe(org.id);

    await expect(
      orgModel.softDeleteOrganization({ confirmName: 'Doomed Co', orgId: org.id }),
    ).rejects.toThrow('ORG_ALREADY_DELETED');
  });
});

describe('OrganizationModel.reclaimMemberRemainingCredit', () => {
  /** Org funded with $20, one member accepted into it. */
  const setupFundedOrgWithMember = async () => {
    const org = await orgModel.createOrganization({ name: 'Reclaim Co', ownerUserId: ownerId });
    await orgModel.addManualCredit({
      amountMicroUsd: 20_000_000,
      amountToman: 100_000,
      createdByUserId: ownerId,
      fxRateTomanPerUsd: 5000,
      orgId: org.id,
    });
    const invite = await orgModel.createInvite({
      identifierType: 'email',
      identifierValue: 'member@example.com',
      invitedByUserId: ownerId,
      orgId: org.id,
      role: 'member',
    });
    const { member } = await orgModel.acceptInvite({
      email: 'member@example.com',
      token: invite.token,
      userId: memberId,
    });
    return { member, org };
  };

  it('zeroes the period cap alongside the reservation and preserves usage history', async () => {
    const { member, org } = await setupFundedOrgWithMember();
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: member.id,
      period: 'daily',
      periodAmountMicroUsd: 10_000_000,
    });
    await orgModel.syncMemberBudgetUsage({
      orgMemberId: member.id,
      settledUsageMicroUsd: 4_000_000,
    });

    const { budget, organization } = await orgModel.reclaimMemberRemainingCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: member.id,
      remainingMicroUsd: 6_000_000,
    });

    expect(Number(budget!.periodAmountMicroUsd)).toBe(0);
    expect(Number(budget!.reservedMicroUsd)).toBe(0);
    expect(budget!.isActive).toBe(false);
    expect(budget!.renewalStatus).toBe('settled');
    // Usage history is not money and must survive the reclaim.
    expect(Number(budget!.settledUsageMicroUsd)).toBe(4_000_000);
    expect(Number(organization.walletBalanceMicroUsd)).toBe(16_000_000);
  });

  it('debits the wallet in full when the same cap is re-allocated after a reclaim', async () => {
    // Regression: a stale `periodAmountMicroUsd` made allocate compute delta = 0
    // and hand out a fully funded budget without touching the org wallet.
    const { member, org } = await setupFundedOrgWithMember();
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: member.id,
      period: 'daily',
      periodAmountMicroUsd: 10_000_000,
    });
    await orgModel.reclaimMemberRemainingCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: member.id,
      remainingMicroUsd: 10_000_000,
    });

    const { budget, organization, transaction } = await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: member.id,
      period: 'daily',
      periodAmountMicroUsd: 10_000_000,
    });

    expect(Number(budget.periodAmountMicroUsd)).toBe(10_000_000);
    expect(transaction).not.toBeNull();
    expect(Number(transaction!.amountMicroUsd)).toBe(10_000_000);
    // $20 funded, $10 allocated, $10 reclaimed, $10 allocated again → $10 left.
    expect(Number(organization.walletBalanceMicroUsd)).toBe(10_000_000);
  });

  it('does not restore member credit onto an organization deleted with a balance', async () => {
    const { member, org } = await setupFundedOrgWithMember();
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: member.id,
      period: 'daily',
      periodAmountMicroUsd: 10_000_000,
    });

    const deleted = await orgModel.softDeleteOrganization({
      confirmName: 'Reclaim Co',
      orgId: org.id,
    });
    expect(Number(deleted.organization.walletBalanceMicroUsd)).toBe(0);
    expect(await serverDB.query.aicoKeyOutbox.findMany()).toContainEqual(
      expect.objectContaining({
        orgId: org.id,
        orgMemberId: member.id,
        action: 'reclaim_member',
        payload: expect.objectContaining({
          reason: 'org_deleted',
          expected: expect.objectContaining({ grantRevision: 1 }),
        }),
      }),
    );

    const reclaimed = await orgModel.reclaimMemberRemainingCredit({
      orgId: org.id,
      orgMemberId: member.id,
      remainingMicroUsd: 10_000_000,
    });

    expect(Number(reclaimed.organization.walletBalanceMicroUsd)).toBe(0);
    expect(reclaimed.transaction?.type).toBe('adjustment');
    expect(reclaimed.transaction?.metadata).toMatchObject({
      forfeitedMicroUsd: 10_000_000,
      reason: 'org_deleted',
    });
  });

  it('is a no-op on a second reclaim and never credits the wallet twice', async () => {
    const { member, org } = await setupFundedOrgWithMember();
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: member.id,
      period: 'daily',
      periodAmountMicroUsd: 10_000_000,
    });
    await orgModel.reclaimMemberRemainingCredit({
      orgId: org.id,
      orgMemberId: member.id,
      remainingMicroUsd: 10_000_000,
    });

    const second = await orgModel.reclaimMemberRemainingCredit({
      orgId: org.id,
      orgMemberId: member.id,
      remainingMicroUsd: 10_000_000,
    });

    expect(second.transaction).toBeNull();
    expect(Number(second.organization.walletBalanceMicroUsd)).toBe(20_000_000);
  });

  it('stamps a caller-supplied description onto the ledger row', async () => {
    const { member, org } = await setupFundedOrgWithMember();
    await orgModel.allocateMemberCredit({
      createdByUserId: ownerId,
      orgId: org.id,
      orgMemberId: member.id,
      period: 'daily',
      periodAmountMicroUsd: 5_000_000,
    });

    const { transaction } = await orgModel.reclaimMemberRemainingCredit({
      description: 'Sweep sweep-batch-1: reclaim',
      orgId: org.id,
      orgMemberId: member.id,
      remainingMicroUsd: 5_000_000,
    });

    expect(transaction!.description).toBe('Sweep sweep-batch-1: reclaim');
    expect(transaction!.type).toBe('reclaim');
  });
});
