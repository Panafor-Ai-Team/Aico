import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  type OrganizationInviteItem,
  organizationInvites,
  type OrganizationMemberItem,
  organizationMembers,
  organizations,
  orgNotices,
} from '../../schemas/aicoOrganization';
import type { LobeChatDatabase, Transaction } from '../../type';
import { isProductBudgetPeriod } from '../../utils/aicoMoney';
import type { OrganizationModel } from '../organization';
import { assignInvitedAssistants } from './assistants';
import { audit, notifyManagers, readWorkspaceScope } from './governance';
import { assignTeamLink, lockJoiningTeam } from './teamLifecycle';

export async function readAcceptedInvite(
  db: LobeChatDatabase,
  token: string,
  userId: string,
  inviteId: string,
) {
  const [result] = await db
    .select({ funding: organizationInvites.acceptedFunding, member: organizationMembers })
    .from(organizationInvites)
    .innerJoin(
      organizationMembers,
      and(
        eq(organizationMembers.orgId, organizationInvites.orgId),
        eq(organizationMembers.userId, organizationInvites.acceptedByUserId),
        eq(
          organizationMembers.membershipGeneration,
          organizationInvites.acceptedMembershipGeneration,
        ),
        eq(organizationMembers.status, 'active'),
      ),
    )
    .innerJoin(
      organizations,
      and(eq(organizations.id, organizationInvites.orgId), eq(organizations.status, 'active')),
    )
    .where(
      and(
        eq(organizationInvites.id, inviteId),
        eq(organizationInvites.token, token),
        eq(organizationInvites.status, 'accepted'),
        eq(organizationInvites.acceptedByUserId, userId),
      ),
    );
  if (!result) throw new Error('INVITE_NOT_PENDING');
  const { member, funding } = result;
  return { member, orgId: member.orgId, ...(funding ? { funding } : {}) };
}

async function finishClaim(
  tx: Transaction,
  invite: OrganizationInviteItem,
  member: OrganizationMemberItem,
  funding?: 'funded' | 'unfunded',
) {
  await tx
    .update(organizationInvites)
    .set({
      acceptedFunding: funding ?? null,
      acceptedMembershipGeneration: member.membershipGeneration,
    })
    .where(eq(organizationInvites.id, invite.id));
  return { member, orgId: invite.orgId, ...(funding ? { funding } : {}) };
}

export async function claimInvite(
  tx: Transaction,
  invite: OrganizationInviteItem,
  identifier: string,
  params: { token: string; userId: string },
  model: OrganizationModel,
) {
  const teamId = await lockJoiningTeam(tx, invite.orgId, invite.targetTeamId, params.userId);
  const participants = await tx
    .select()
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.orgId, invite.orgId),
        inArray(organizationMembers.userId, [params.userId, invite.invitedByUserId]),
      ),
    )
    .orderBy(organizationMembers.id)
    .for('update');
  const existing = participants.find((member) => member.userId === params.userId);
  const inviter = participants.find((member) => member.userId === invite.invitedByUserId);
  if (
    !inviter ||
    inviter.status !== 'active' ||
    (invite.inviterGeneration ?? 1) !== inviter.membershipGeneration
  )
    throw new Error('INVITER_NO_LONGER_AUTHORIZED');
  await requireInviter(tx, invite, teamId);
  if (existing?.status === 'revocation_pending') {
    throw new Error('MEMBER_REMOVAL_IN_PROGRESS');
  }

  const [claimed] = await tx
    .update(organizationInvites)
    .set({
      status: 'accepted',
      acceptedAt: sql`clock_timestamp()`,
      acceptedByUserId: params.userId,
    })
    .where(
      and(
        eq(organizationInvites.id, invite.id),
        eq(organizationInvites.orgId, invite.orgId),
        eq(organizationInvites.token, params.token),
        eq(organizationInvites.status, 'pending'),
        eq(organizationInvites.identifierType, invite.identifierType),
        eq(organizationInvites.identifierValue, identifier),
        eq(organizationInvites.invitedByUserId, invite.invitedByUserId),
        eq(organizationInvites.role, invite.role),
        invite.targetTeamId
          ? eq(organizationInvites.targetTeamId, teamId)
          : isNull(organizationInvites.targetTeamId),
        sql`${organizationInvites.expiresAt} > clock_timestamp()`,
      ),
    )
    .returning({ id: organizationInvites.id });
  if (!claimed) throw new Error('INVITE_NOT_PENDING');
  if (existing?.status === 'active') return finishClaim(tx, invite, existing);
  if (existing?.status === 'disabled') throw new Error('MEMBER_NOT_ACTIVE');

  let member: OrganizationMemberItem;
  if (existing) {
    const [updated] = await tx
      .update(organizationMembers)
      .set({
        invitedByUserId: invite.invitedByUserId,
        joinedAt: new Date(),
        leftAt: null,
        membershipGeneration: existing.membershipGeneration + 1,
        role: invite.role,
        status: 'active',
      })
      .where(eq(organizationMembers.id, existing.id))
      .returning();
    member = updated;
  } else {
    const [created] = await tx
      .insert(organizationMembers)
      .values({
        invitedByUserId: invite.invitedByUserId,
        joinedAt: new Date(),
        orgId: invite.orgId,
        role: invite.role,
        status: 'active',
        userId: params.userId,
      })
      .returning();
    member = created;
  }

  await assignTeamLink(tx, member.id, teamId);
  const { orgId, invitedByUserId, assistantIds, promisedAmountMicroUsd, promisedPeriod } = invite;
  const generation = member.membershipGeneration;
  await assignInvitedAssistants(tx, orgId, invitedByUserId, member.id, generation, assistantIds);
  await audit(tx, orgId, inviter.id, 'accept', member.id, teamId);
  if (!promisedAmountMicroUsd) return finishClaim(tx, invite, member);
  if (!promisedPeriod || !isProductBudgetPeriod(promisedPeriod)) throw new Error('INVALID_PERIOD');
  try {
    await model.allocateMemberCredit({
      createdByUserId: invitedByUserId,
      orgId,
      orgMemberId: member.id,
      period: promisedPeriod,
      periodAmountMicroUsd: promisedAmountMicroUsd,
      sourceId: invite.id,
    });
  } catch (error) {
    if (!(
      error instanceof Error &&
      ['TEAM_CAP_EXCEEDED', 'INSUFFICIENT_ORG_BALANCE'].includes(error.message)
    ))
      throw error;
    await notifyManagers(tx, orgId, invite.id, 'unfunded');
    await tx
      .insert(orgNotices)
      .values({ orgId, orgMemberId: member.id, generation, eventId: invite.id, kind: 'unfunded' })
      .onConflictDoNothing();
    return finishClaim(tx, invite, member, 'unfunded');
  }
  return finishClaim(tx, invite, member, 'funded');
}

export async function requireInviter(
  tx: Transaction,
  invite: {
    orgId: string;
    invitedByUserId: string;
    role: string;
    targetTeamId?: string | null;
    promisedAmountMicroUsd?: number | null;
    assistantIds?: string[] | null;
  },
  teamId: string,
) {
  const actor = await readWorkspaceScope(tx, invite.orgId, invite.invitedByUserId);
  if (actor.manager) return;
  if (
    invite.role !== 'member' ||
    !invite.targetTeamId ||
    invite.promisedAmountMicroUsd ||
    invite.assistantIds?.length ||
    !actor.managedTeamIds.includes(teamId)
  )
    throw new Error('INVITER_NO_LONGER_AUTHORIZED');
}
