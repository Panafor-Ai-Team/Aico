import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  memberBudgetCycles,
  type MemberBudgetItem,
  organizationMembers,
  organizations,
  organizationTeamAdmins,
  organizationTeamMembers,
  organizationTeams,
  orgAuditLogs,
  orgBudgetRequests,
  orgNotices,
  orgTeamLimits,
} from '../../schemas/aicoOrganization';
import type { LobeChatDatabase, Transaction } from '../../type';
import { currentCycleLimitMicroUsd } from '../../utils/aicoMoney';

export function grantIdentity(
  b: Pick<MemberBudgetItem, 'id' | 'ledgerEpoch' | 'grantRevision'> | null,
  generation: number,
) {
  return b ? [generation, b.id, b.ledgerEpoch, b.grantRevision].join(':') : null;
}

export async function readWorkspaceScope(tx: LobeChatDatabase, orgId: string, userId: string) {
  const [row] = await tx
    .select({
      id: organizationMembers.id,
      generation: organizationMembers.membershipGeneration,
      role: organizationMembers.role,
      owner: organizations.ownerUserId,
      teamId: organizationTeams.id,
    })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizationMembers.orgId, organizations.id))
    .leftJoin(
      organizationTeamMembers,
      eq(organizationTeamMembers.orgMemberId, organizationMembers.id),
    )
    .leftJoin(
      organizationTeams,
      and(
        eq(organizationTeams.id, organizationTeamMembers.teamId),
        eq(organizationTeams.orgId, orgId),
        isNull(organizationTeams.archivedAt),
      ),
    )
    .where(
      and(
        eq(organizationMembers.orgId, orgId),
        eq(organizationMembers.userId, userId),
        eq(organizationMembers.status, 'active'),
        eq(organizations.status, 'active'),
      ),
    );
  if (!row || (row.role === 'owner' && row.owner !== userId))
    throw new Error('ORG_MEMBERSHIP_REQUIRED');
  const managed = await tx
    .select({ id: organizationTeams.id })
    .from(organizationTeamAdmins)
    .innerJoin(
      organizationTeams,
      and(
        eq(organizationTeams.id, organizationTeamAdmins.teamId),
        eq(organizationTeams.orgId, orgId),
        isNull(organizationTeams.archivedAt),
      ),
    )
    .where(
      and(
        eq(organizationTeamAdmins.orgId, orgId),
        eq(organizationTeamAdmins.orgMemberId, row.id),
        eq(organizationTeamAdmins.generation, row.generation),
        isNull(organizationTeamAdmins.revokedAt),
      ),
    );
  return {
    id: row.id,
    generation: row.generation,
    role: row.role,
    teamId: row.teamId,
    manager: row.role === 'owner' || row.role === 'admin',
    managedTeamIds: managed.map((m) => m.id),
  };
}

export type WorkspaceScope = Awaited<ReturnType<typeof readWorkspaceScope>>;

export function requireManager(actor: WorkspaceScope) {
  if (!actor.manager) throw new Error('ORG_MANAGER_REQUIRED');
}

export async function audit(
  tx: Transaction,
  orgId: string,
  actorId: string,
  action: string,
  targetId: string,
  teamId?: string | null,
) {
  await tx.insert(orgAuditLogs).values({ orgId, actorId, action, targetId, teamId });
}

export async function notifyManagers(
  tx: Transaction,
  orgId: string,
  eventId: string,
  kind: string,
) {
  const recipients = await tx
    .select({
      orgMemberId: organizationMembers.id,
      generation: organizationMembers.membershipGeneration,
    })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.orgId, orgId),
        eq(organizationMembers.status, 'active'),
        inArray(organizationMembers.role, ['owner', 'admin']),
      ),
    );
  if (recipients.length)
    await tx
      .insert(orgNotices)
      .values(recipients.map((r) => ({ ...r, orgId, eventId, kind })))
      .onConflictDoNothing();
}

// Include revocations until the grant settles, even after roster access ends.
const commitmentSql = sql`SUM(greatest(
        CASE WHEN b.period_amount_micro_usd>0 THEN b.period_amount_micro_usd
          ELSE greatest(0,b.reserved_micro_usd-coalesce(b.pending_period_amount_micro_usd,0)) END,
        CASE WHEN b.pending_period_amount_micro_usd>0 THEN b.pending_period_amount_micro_usd
          ELSE coalesce(b.renewal_amount_micro_usd,b.period_amount_micro_usd,0) END
      ))`;

export async function teamCommitments(tx: Transaction, orgId: string, teamIds: string[]) {
  const totals = new Map<string, number>();
  if (!teamIds.length) return totals;
  const { rows } = await tx.execute<{ team_id: string; total: string }>(sql`
    SELECT link.team_id, ${commitmentSql} AS total
    FROM organization_team_members link
    INNER JOIN organization_members m ON m.id=link.org_member_id AND m.org_id=${orgId}
    INNER JOIN member_budgets b ON b.org_member_id=m.id AND b.org_id=m.org_id AND b.renewal_status <> 'settled'
    WHERE link.team_id IN (${sql.join(
      teamIds.map((id) => sql`${id}`),
      sql`, `,
    )})
    GROUP BY link.team_id`);
  for (const { team_id, total } of rows) {
    const amount = Number(total);
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('INVALID_TEAM_COMMITMENT');
    totals.set(team_id, amount);
  }
  return totals;
}

// Evaluate the post-mutation state in the same transaction. An exception rolls back
// all effects, including debits and outbox entries. Spent money never frees cap.
// Reserve headroom for a larger replacement, without counting both periods.
// Different members can renew on different days or be delayed independently.
export async function checkCapacity(tx: Transaction, orgId: string, teamId?: string) {
  const result = await tx.execute<{ reason: string }>(sql`
    SELECT CASE WHEN l.seats IS NOT NULL AND count(*) FILTER (WHERE m.status='active')>l.seats
      THEN 'TEAM_SEATS_EXCEEDED' ELSE 'TEAM_CAP_EXCEEDED' END AS reason
    FROM org_team_limits l
    INNER JOIN organization_team_members link ON link.team_id=l.team_id
    INNER JOIN organization_members m ON m.id=link.org_member_id AND m.org_id=l.org_id
    LEFT JOIN member_budgets b ON b.org_member_id=m.id AND b.org_id=l.org_id AND b.renewal_status <> 'settled'
    WHERE l.org_id=${orgId} ${teamId ? sql`AND l.team_id=${teamId}` : sql``}
    GROUP BY l.team_id,l.seats,l.cap_micro_usd
    HAVING count(*) FILTER (WHERE m.status='active')>l.seats OR
      ${commitmentSql}>l.cap_micro_usd
    LIMIT 1`);
  if (result.rows[0]) throw new Error(result.rows[0].reason);
}

export const cancelRequests = async (tx: Transaction, orgId: string, memberIds: string[]) => {
  if (!memberIds.length) return;
  const cancelled = await tx
    .update(orgBudgetRequests)
    .set({ status: 'cancelled', decidedAt: new Date() })
    .where(
      and(
        eq(orgBudgetRequests.orgId, orgId),
        inArray(orgBudgetRequests.orgMemberId, memberIds),
        inArray(orgBudgetRequests.status, ['pending', 'escalated']),
      ),
    )
    .returning();
  if (cancelled.length)
    await tx
      .insert(orgNotices)
      .values(
        cancelled.map((r) => ({
          orgId,
          orgMemberId: r.orgMemberId,
          generation: r.generation,
          eventId: r.id,
          kind: 'cancelled',
        })),
      )
      .onConflictDoNothing();
};

export async function retireTeam(tx: Transaction, orgId: string, teamId: string, moving: string[]) {
  await tx
    .update(organizationTeamAdmins)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(organizationTeamAdmins.orgId, orgId),
        eq(organizationTeamAdmins.teamId, teamId),
        isNull(organizationTeamAdmins.revokedAt),
      ),
    );
  await cancelRequests(tx, orgId, moving);
}

// Preserve the original epoch before its mutable budget is reset. Rows closed
// before this release are intentionally not reconstructed from today's team.
export async function closeCycle(
  tx: Transaction,
  b: MemberBudgetItem,
  reason: 'renewal' | 'reclaim',
  refund: number,
  held: number,
) {
  const [member] = await tx
    .select({ generation: organizationMembers.membershipGeneration })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.id, b.orgMemberId), eq(organizationMembers.orgId, b.orgId)));
  if (!member) throw new Error('MEMBER_NOT_FOUND');
  const scope = and(
    eq(orgBudgetRequests.orgId, b.orgId),
    eq(orgBudgetRequests.budgetId, b.id),
    eq(orgBudgetRequests.orgMemberId, b.orgMemberId),
    eq(orgBudgetRequests.generation, member.generation),
    eq(orgBudgetRequests.epoch, b.ledgerEpoch),
  );
  const [requests] = await tx
    .select({ n: sql<number>`count(*)::integer` })
    .from(orgBudgetRequests)
    .where(scope);
  await tx.insert(memberBudgetCycles).values({
    orgId: b.orgId,
    orgMemberId: b.orgMemberId,
    generation: member.generation,
    budgetId: b.id,
    epoch: b.ledgerEpoch,
    period: b.period,
    startsAt: b.currentPeriodStart,
    endsAt: b.currentPeriodEnd,
    base: b.baseAmountMicroUsd,
    temporary: b.temporaryMicroUsd,
    funded: currentCycleLimitMicroUsd(b),
    spent: b.settledUsageMicroUsd,
    held,
    refund,
    prepaid: b.pendingPeriodAmountMicroUsd ?? 0,
    closeReason: reason,
    requestCount: requests.n,
    revision: b.grantRevision,
  });
  await tx
    .update(orgBudgetRequests)
    .set({ status: 'expired', decidedAt: new Date() })
    .where(and(scope, inArray(orgBudgetRequests.status, ['pending', 'escalated'])));
}

export async function setTeamLimits(
  tx: Transaction,
  actor: WorkspaceScope,
  input: {
    defaultPeriod?: string | null;
    defaultAmount?: number | null;
    teamType?: string | null;
    orgId: string;
    teamId: string;
    cap: number | null;
    seats: number | null;
    delegate: boolean;
    revision: number;
  },
) {
  requireManager(actor);
  const { orgId, teamId, revision } = input;
  const [current] = await tx
    .select()
    .from(orgTeamLimits)
    .where(and(eq(orgTeamLimits.teamId, teamId), eq(orgTeamLimits.orgId, orgId)));
  if ((current?.revision ?? 0) !== revision) throw new Error('STALE_PREVIEW');
  if (input.delegate && input.cap === null) throw new Error('TEAM_CAP_REQUIRED');
  const [active] = await tx
    .select()
    .from(organizationTeams)
    .where(
      and(
        eq(organizationTeams.orgId, orgId),
        eq(organizationTeams.id, teamId),
        isNull(organizationTeams.archivedAt),
      ),
    );
  if (!active) throw new Error('TEAM_NOT_FOUND');
  if ((input.defaultAmount == null) !== (input.defaultPeriod == null))
    throw new Error('INVALID_AMOUNT');
  const limits = {
    teamType: input.teamType,
    defaultPeriod: input.defaultPeriod,
    defaultAmount: input.defaultAmount,
    cap: input.cap,
    seats: input.seats,
    delegate: input.delegate,
    revision: revision + 1,
  };
  if (current)
    await tx
      .update(orgTeamLimits)
      .set(limits)
      .where(and(eq(orgTeamLimits.orgId, orgId), eq(orgTeamLimits.teamId, teamId)));
  else await tx.insert(orgTeamLimits).values({ orgId, teamId, ...limits });
  await checkCapacity(tx, orgId, teamId);
  await audit(tx, orgId, actor.id, 'limits', teamId, teamId);
}
