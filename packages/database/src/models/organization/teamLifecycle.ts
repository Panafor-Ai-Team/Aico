import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';

import {
  aicoSecurityAuditLogs,
  memberBudgets,
  organizationInvites,
  organizationMembers,
  organizations,
  organizationTeamMembers,
  organizationTeams,
} from '../../schemas/aicoOrganization';
import type { Transaction } from '../../type';
import { audit, cancelRequests, checkCapacity, retireTeam } from './governance';

export const lockAdministration = async (tx: Transaction, orgId: string) => {
  if (!orgId) throw new Error('ORG_NOT_FOUND');
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended('org_admin:' || ${orgId}::text, 0::bigint))`,
  );
};

export const lockOrganization = async (tx: Transaction, orgId: string) => {
  const [org] = await tx
    .select({ status: organizations.status })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .for('update');
  if (!org) throw new Error('ORG_NOT_FOUND');
  if (org.status !== 'active') throw new Error('ORG_NOT_ACTIVE');
};

export const lockJoiningTeam = async (
  tx: Transaction,
  orgId: string,
  teamId?: string | null,
  joiningUserId?: string,
) => {
  await lockAdministration(tx, orgId);
  const [team] = await tx
    .select()
    .from(organizationTeams)
    .where(
      and(
        eq(organizationTeams.orgId, orgId),
        isNull(organizationTeams.archivedAt),
        teamId ? eq(organizationTeams.id, teamId) : eq(organizationTeams.isDefault, true),
      ),
    )
    .for('update');
  if (!team) throw new Error(teamId ? 'TEAM_NOT_FOUND' : 'DEFAULT_TEAM_MISSING');
  if (joiningUserId)
    await tx
      .select({ id: memberBudgets.id })
      .from(memberBudgets)
      .where(
        and(
          eq(memberBudgets.orgId, orgId),
          inArray(
            memberBudgets.orgMemberId,
            tx
              .select({ id: organizationMembers.id })
              .from(organizationMembers)
              .where(
                and(
                  eq(organizationMembers.orgId, orgId),
                  eq(organizationMembers.userId, joiningUserId),
                ),
              ),
          ),
        ),
      )
      .orderBy(memberBudgets.id)
      .for('update');
  await lockOrganization(tx, orgId);
  return team.id;
};

export const assignTeamLink = async (tx: Transaction, orgMemberId: string, teamId: string) => {
  const [link] = await tx
    .insert(organizationTeamMembers)
    .values({ orgMemberId, teamId })
    .onConflictDoUpdate({
      target: organizationTeamMembers.orgMemberId,
      set: {
        teamId,
        createdAt: sql`CASE WHEN ${organizationTeamMembers.teamId} IS DISTINCT FROM ${teamId}
        THEN clock_timestamp() ELSE ${organizationTeamMembers.createdAt} END`,
      },
    })
    .returning();
  const [team] = await tx
    .select({ orgId: organizationTeams.orgId })
    .from(organizationTeams)
    .where(and(eq(organizationTeams.id, teamId), isNull(organizationTeams.archivedAt)));
  if (!team) throw new Error('TEAM_NOT_FOUND');
  await checkCapacity(tx, team.orgId, teamId);
  return link;
};

export interface ArchiveInput {
  actorUserId: string;
  destinationTeamId: string;
  orgId: string;
  teamId: string;
}

export const archiveTeam = async (tx: Transaction, input: ArchiveInput) => {
  const { actorUserId, destinationTeamId, orgId, teamId } = input;
  await lockAdministration(tx, orgId);
  const locked = await tx
    .select()
    .from(organizationTeams)
    .where(
      and(
        eq(organizationTeams.orgId, orgId),
        isNull(organizationTeams.archivedAt),
        inArray(organizationTeams.id, [teamId, destinationTeamId]),
      ),
    )
    .orderBy(asc(organizationTeams.id))
    .for('update');
  const source = locked.find((team) => team.id === teamId);
  if (!source) return null;
  if (source.isDefault) throw new Error('CANNOT_DELETE_DEFAULT_TEAM');
  if (teamId === destinationTeamId || !locked.some((team) => team.id === destinationTeamId)) {
    throw new Error('INVALID_ARCHIVE_DESTINATION');
  }
  await lockOrganization(tx, orgId);
  const members = await tx
    .select({
      id: organizationMembers.id,
      orgId: organizationMembers.orgId,
      role: organizationMembers.role,
      status: organizationMembers.status,
      userId: organizationMembers.userId,
    })
    .from(organizationMembers)
    .where(
      or(
        and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, actorUserId)),
        inArray(
          organizationMembers.id,
          tx
            .select({ id: organizationTeamMembers.orgMemberId })
            .from(organizationTeamMembers)
            .where(eq(organizationTeamMembers.teamId, teamId)),
        ),
      ),
    )
    .orderBy(asc(organizationMembers.id))
    .for('update');
  if (members.some((member) => member.orgId !== orgId)) throw new Error('INVALID_TEAM_MEMBERSHIP');
  const actor = members.find(
    (member) => member.userId === actorUserId && member.status === 'active',
  );
  if (!actor || !['owner', 'admin'].includes(actor.role)) throw new Error('ORG_MANAGER_REQUIRED');

  // Lock old-client writes too. Any link that appeared after the membership
  // locks were acquired must be revalidated rather than silently transferred.
  const links = await tx
    .select()
    .from(organizationTeamMembers)
    .where(eq(organizationTeamMembers.teamId, teamId))
    .orderBy(asc(organizationTeamMembers.id))
    .for('update');
  const byId = new Map(members.map((member) => [member.id, member]));
  if (links.some((link) => !byId.has(link.orgMemberId))) throw new Error('STALE_TEAM_MEMBERSHIP');
  const moving = links.filter((link) => byId.get(link.orgMemberId)?.status === 'active');
  if (moving.length) {
    const moved = await tx
      .update(organizationTeamMembers)
      .set({ teamId: destinationTeamId, createdAt: sql`clock_timestamp()` })
      .where(
        and(
          eq(organizationTeamMembers.teamId, teamId),
          inArray(
            organizationTeamMembers.id,
            moving.map((link) => link.id),
          ),
        ),
      )
      .returning({ id: organizationTeamMembers.id });
    if (moved.length !== moving.length) throw new Error('STALE_TEAM_MEMBERSHIP');
  }
  await tx
    .update(organizationInvites)
    .set({ status: 'revoked' })
    .where(
      and(
        eq(organizationInvites.orgId, orgId),
        eq(organizationInvites.targetTeamId, teamId),
        eq(organizationInvites.status, 'pending'),
      ),
    );
  const [archived] = await tx
    .update(organizationTeams)
    .set({
      archivedAt: sql`clock_timestamp()`,
      archivedByMemberId: actor.id,
      archivedIntoTeamId: destinationTeamId,
    })
    .where(
      and(
        eq(organizationTeams.id, teamId),
        eq(organizationTeams.orgId, orgId),
        isNull(organizationTeams.archivedAt),
      ),
    )
    .returning();
  if (!archived) throw new Error('TEAM_NOT_FOUND');
  await tx.insert(aicoSecurityAuditLogs).values({
    organizationId: orgId,
    actorUserId,
    action: 'org.team.archive',
    targetType: 'organization_teams',
    targetId: teamId,
    metadata: { destinationTeamId, movedMembers: moving.length },
  });
  await retireTeam(
    tx,
    orgId,
    teamId,
    moving.map((m) => m.orgMemberId),
  );
  await checkCapacity(tx, orgId, destinationTeamId);
  await audit(tx, orgId, actor.id, 'archive', teamId, teamId);
  return archived;
};

export const moveTeamMember = async (
  tx: Transaction,
  input: { orgId: string; orgMemberId: string; teamId: string; actorUserId: string },
) => {
  const { orgId, orgMemberId, teamId, actorUserId } = input;
  await lockAdministration(tx, orgId);
  const current = await tx.query.organizationTeamMembers.findFirst({
    where: eq(organizationTeamMembers.orgMemberId, orgMemberId),
  });
  const teams = await tx
    .select()
    .from(organizationTeams)
    .where(
      and(
        eq(organizationTeams.orgId, orgId),
        isNull(organizationTeams.archivedAt),
        inArray(organizationTeams.id, current ? [teamId, current.teamId] : [teamId]),
      ),
    )
    .orderBy(asc(organizationTeams.id))
    .for('update');
  if (!teams.some((team) => team.id === teamId)) throw new Error('TEAM_NOT_FOUND');
  if (current && !teams.some((team) => team.id === current.teamId))
    throw new Error('INVALID_TEAM_MEMBERSHIP');
  await lockOrganization(tx, orgId);
  const members = await tx
    .select()
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.orgId, orgId),
        eq(organizationMembers.status, 'active'),
        or(eq(organizationMembers.id, orgMemberId), eq(organizationMembers.userId, actorUserId)),
      ),
    )
    .orderBy(asc(organizationMembers.id))
    .for('update');
  if (!members.some((member) => member.id === orgMemberId)) throw new Error('MEMBER_NOT_FOUND');
  if (
    !members.some(
      (member) => member.userId === actorUserId && ['owner', 'admin'].includes(member.role),
    )
  ) {
    throw new Error('ORG_MANAGER_REQUIRED');
  }
  const actor = members.find((m) => m.userId === actorUserId);
  if (!actor) throw new Error('ORG_MANAGER_REQUIRED');
  if (current?.teamId !== teamId) {
    await cancelRequests(tx, orgId, [orgMemberId]);
    await audit(tx, orgId, actor.id, 'move', orgMemberId, teamId);
  }
  return assignTeamLink(tx, orgMemberId, teamId);
};
