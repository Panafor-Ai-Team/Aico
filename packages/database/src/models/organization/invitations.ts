import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  type OrganizationInviteItem,
  organizationInvites,
  type OrganizationMemberItem,
  organizationMembers,
} from '../../schemas/aicoOrganization';
import type { Transaction } from '../../type';
import { assignTeamLink, lockJoiningTeam } from './teamLifecycle';

export async function claimInvite(
  tx: Transaction,
  invite: OrganizationInviteItem,
  identifier: string,
  params: { token: string; userId: string },
) {
  const teamId = await lockJoiningTeam(tx, invite.orgId, invite.targetTeamId);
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
  if (!inviter || inviter.status !== 'active' || !['admin', 'owner'].includes(inviter.role))
    throw new Error('INVITER_NO_LONGER_AUTHORIZED');
  if (existing?.status === 'revocation_pending') {
    throw new Error('MEMBER_REMOVAL_IN_PROGRESS');
  }

  const [claimed] = await tx
    .update(organizationInvites)
    .set({ status: 'accepted' })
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
  if (existing?.status === 'active') return { member: existing, orgId: invite.orgId };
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
  return { member, orgId: invite.orgId };
}
