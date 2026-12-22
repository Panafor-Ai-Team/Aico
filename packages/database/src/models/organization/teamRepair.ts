import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';

import {
  aicoSecurityAuditLogs,
  organizationMembers,
  organizations,
  organizationTeamMembers,
  organizationTeams,
} from '../../schemas/aicoOrganization';
import type { LobeChatDatabase } from '../../type';
import { lockJoiningTeam } from './teamLifecycle';

// Only a missing link in a single-team organization is unambiguous. A second
// team (even archived), a cross-tenant link or an inactive member needs review.
const candidates = (db: LobeChatDatabase, orgId: string) =>
  db
    .select({
      teamId: organizationTeams.id,
      memberId: organizationMembers.id,
      generation: organizationMembers.membershipGeneration,
      memberRevision: sql<string>`${organizationMembers}.xmin::text`.mapWith(String),
      teamRevision: sql<string>`${organizationTeams}.xmin::text`.mapWith(String),
    })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.orgId))
    .innerJoin(organizationTeams, eq(organizationTeams.orgId, organizations.id))
    .leftJoin(
      organizationTeamMembers,
      eq(organizationTeamMembers.orgMemberId, organizationMembers.id),
    )
    .where(
      and(
        eq(organizations.id, orgId),
        eq(organizations.status, 'active'),
        eq(organizationMembers.status, 'active'),
        eq(organizationTeams.isDefault, true),
        isNull(organizationTeams.archivedAt),
        isNull(organizationTeamMembers.id),
        sql`NOT EXISTS (SELECT 1 FROM organization_teams other WHERE other.org_id = ${organizations.id} AND other.id <> ${organizationTeams.id})`,
      ),
    )
    .orderBy(asc(organizationMembers.id))
    .limit(100);

export async function previewMissingTeamLinks(db: LobeChatDatabase, orgId: string) {
  return await candidates(db, orgId);
}

export async function repairMissingTeamLinks(
  db: LobeChatDatabase,
  orgId: string,
  actorUserId: string,
  expected: Awaited<ReturnType<typeof previewMissingTeamLinks>>,
) {
  if (expected.length === 0) return 0;
  if (expected.length > 100) throw new Error('INVALID_BATCH');
  return db.transaction(async (tx) => {
    const teamId = await lockJoiningTeam(tx, orgId);
    const members = await tx
      .select()
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.orgId, orgId),
          eq(organizationMembers.status, 'active'),
          or(
            eq(organizationMembers.userId, actorUserId),
            inArray(
              organizationMembers.id,
              expected.map((row) => row.memberId),
            ),
          ),
        ),
      )
      .orderBy(asc(organizationMembers.id))
      .for('update');
    if (!members.some((m) => m.userId === actorUserId && m.role === 'owner'))
      throw new Error('ORG_OWNER_REQUIRED');
    const current = await candidates(tx, orgId);
    if (
      current.length !== expected.length ||
      current.some(
        (row, i) =>
          row.teamId !== teamId ||
          row.teamId !== expected[i].teamId ||
          row.memberId !== expected[i].memberId ||
          row.generation !== expected[i].generation ||
          row.memberRevision !== expected[i].memberRevision ||
          row.teamRevision !== expected[i].teamRevision,
      )
    )
      throw new Error('STALE_TEAM_REPAIR');
    await tx
      .insert(organizationTeamMembers)
      .values(current.map(({ memberId }) => ({ orgMemberId: memberId, teamId })));
    await tx.insert(aicoSecurityAuditLogs).values(
      current.map(({ memberId, generation }) => ({
        actorUserId,
        organizationId: orgId,
        action: 'org.team.repair',
        targetId: memberId,
        targetType: 'organization_members',
        metadata: { teamId, generation },
      })),
    );
    return current.length;
  });
}
