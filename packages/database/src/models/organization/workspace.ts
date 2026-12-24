import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';

import {
  aicoKeyOutbox,
  memberBudgetCycles as cycles,
  memberBudgets as budgets,
  organizationMembers as members,
  organizations,
  organizationTeamAdmins as admins,
  organizationTeamMembers as links,
  organizationTeams as teams,
  orgAssistants,
  orgAuditLogs,
  orgBudgetRequests as requests,
  orgNotices,
  orgTeamLimits as limits,
} from '../../schemas/aicoOrganization';
import { users } from '../../schemas/user';
import type { LobeChatDatabase, Transaction } from '../../type';
import { currentCycleLimitMicroUsd } from '../../utils/aicoMoney';
import { OrganizationModel, reclaimSnapshotOf } from '../organization';
import {
  audit,
  cancelRequests,
  grantIdentity,
  notifyManagers,
  readWorkspaceScope,
  requireManager,
  teamCommitments,
  type WorkspaceScope,
} from './governance';
import { lockAdministration, lockOrganization } from './teamLifecycle';

export type Target = { orgId: string; memberId: string; generation: number };

// Advisory locks serialize administrative writers, never ordinary settlements.
// Wait on selected budgets before taking the wallet lock, in stable order.
export async function withActor<T>(
  db: LobeChatDatabase,
  orgId: string,
  userId: string,
  ids: string[],
  run: (tx: Transaction, actor: WorkspaceScope) => Promise<T>,
  teamIds: string[] = [],
) {
  return db.transaction(async (tx) => {
    await lockAdministration(tx, orgId);
    const initial = await readWorkspaceScope(tx, orgId, userId);
    if (teamIds.length || ids.length) {
      const from = ids.length
        ? inArray(
            teams.id,
            tx.select({ id: links.teamId }).from(links).where(inArray(links.orgMemberId, ids)),
          )
        : undefined;
      await tx
        .select({ id: teams.id })
        .from(teams)
        .where(
          and(
            eq(teams.orgId, orgId),
            or(from, teamIds.length ? inArray(teams.id, teamIds) : undefined),
          ),
        )
        .orderBy(teams.id)
        .for('update');
    }
    if (ids.length)
      await tx
        .select({ id: budgets.id })
        .from(budgets)
        .where(and(eq(budgets.orgId, orgId), inArray(budgets.orgMemberId, ids)))
        .orderBy(budgets.id)
        .for('update');
    await lockOrganization(tx, orgId);
    await tx
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.orgId, orgId), inArray(members.id, [...ids, initial.id])))
      .orderBy(members.id)
      .for('update');
    const actor = await readWorkspaceScope(tx, orgId, userId);
    if (actor.id !== initial.id || actor.generation !== initial.generation)
      throw new Error('STALE_MEMBERSHIP');
    return run(tx, actor);
  });
}

export async function targetScope(tx: Transaction, input: Target) {
  const [member] = await tx
    .select()
    .from(members)
    .where(
      and(
        eq(members.orgId, input.orgId),
        eq(members.id, input.memberId),
        eq(members.status, 'active'),
        eq(members.membershipGeneration, input.generation),
      ),
    );
  if (!member) throw new Error('STALE_MEMBERSHIP');
  return readWorkspaceScope(tx, input.orgId, member.userId);
}

export function ordinaryTarget(actor: WorkspaceScope, target: WorkspaceScope) {
  return (
    actor.id !== target.id &&
    target.teamId &&
    actor.managedTeamIds.includes(target.teamId) &&
    target.role === 'member' &&
    target.managedTeamIds.length === 0
  );
}

export async function checkSelf(
  tx: Transaction,
  actor: WorkspaceScope,
  orgId: string,
  confirm?: boolean,
  reason?: string,
) {
  if (actor.role !== 'owner' || !confirm || !reason?.trim())
    throw new Error('SELF_APPROVAL_FORBIDDEN');
  const others = await tx
    .select({ id: members.id })
    .from(members)
    .where(
      and(
        eq(members.orgId, orgId),
        ne(members.id, actor.id),
        eq(members.status, 'active'),
        inArray(members.role, ['admin', 'owner']),
      ),
    )
    .limit(1);
  if (others.length) throw new Error('SELF_APPROVAL_FORBIDDEN');
}

export async function setAdmin(
  tx: Transaction,
  actor: WorkspaceScope,
  input: Target & { teamId: string; enabled: boolean },
) {
  requireManager(actor);
  const target = await targetScope(tx, input);
  const { teamId, orgId, memberId: orgMemberId, generation } = input;
  const [team] = await tx
    .select()
    .from(teams)
    .where(and(eq(teams.orgId, orgId), eq(teams.id, teamId), isNull(teams.archivedAt)));
  if (!team || (target.manager && input.enabled)) throw new Error('INVALID_ASSIGNMENT');
  if (input.enabled)
    await tx
      .insert(admins)
      .values({ orgId, teamId, orgMemberId, generation, appointedBy: actor.id })
      .onConflictDoNothing();
  else
    await tx
      .update(admins)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(admins.orgId, orgId),
          eq(admins.orgMemberId, orgMemberId),
          eq(admins.generation, generation),
          eq(admins.teamId, teamId),
          isNull(admins.revokedAt),
        ),
      );
  await audit(tx, orgId, actor.id, input.enabled ? 'appoint' : 'revoke', orgMemberId, teamId);
}

export async function transferOwner(tx: Transaction, actor: WorkspaceScope, input: Target) {
  if (actor.role !== 'owner' || actor.id === input.memberId) throw new Error('OWNER_REQUIRED');
  const target = await targetScope(tx, input);
  await new OrganizationModel(tx).updateMemberRole({
    orgId: input.orgId,
    memberId: target.id,
    role: 'owner',
  });
  await audit(tx, input.orgId, actor.id, 'transfer', target.id);
}

export async function removeFromWorkspace(
  tx: Transaction,
  actor: WorkspaceScope,
  userId: string,
  input: Target,
) {
  const target = await targetScope(tx, input);
  if (
    target.role === 'owner' ||
    target.id === actor.id ||
    (!actor.manager && !ordinaryTarget(actor, target))
  )
    throw new Error('REMOVAL_FORBIDDEN');
  const { orgId, memberId: orgMemberId, generation } = input;
  const [budget] = await tx
    .select()
    .from(budgets)
    .where(and(eq(budgets.orgId, orgId), eq(budgets.orgMemberId, orgMemberId)));
  const pending = budget && budget.renewalStatus !== 'settled';
  const [changed] = await tx
    .update(members)
    .set({ status: pending ? 'revocation_pending' : 'left', leftAt: pending ? null : new Date() })
    .where(
      and(
        eq(members.orgId, orgId),
        eq(members.id, orgMemberId),
        eq(members.membershipGeneration, generation),
        eq(members.status, 'active'),
      ),
    )
    .returning();
  if (!changed) throw new Error('STALE_MEMBERSHIP');
  await tx
    .update(admins)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(admins.orgId, orgId),
        eq(admins.orgMemberId, orgMemberId),
        eq(admins.generation, generation),
        isNull(admins.revokedAt),
      ),
    );
  await cancelRequests(tx, orgId, [orgMemberId]);
  if (pending)
    await tx
      .update(budgets)
      .set({ isActive: false })
      .where(and(eq(budgets.orgId, orgId), eq(budgets.id, budget.id)));
  if (pending)
    await tx.insert(aicoKeyOutbox).values({
      action: 'reclaim_member',
      orgId,
      orgMemberId,
      nextAttemptAt: new Date(),
      payload: {
        generation,
        createdByUserId: userId,
        budgetId: budget.id,
        revision: budget.grantRevision,
        expected: reclaimSnapshotOf(budget),
      },
    });
  await audit(tx, orgId, actor.id, 'remove', orgMemberId, target.teamId);
  await notifyManagers(tx, orgId, orgMemberId + '-' + generation, 'removed');
  return changed;
}

export async function readWorkspace(tx: Transaction, orgId: string, userId: string) {
  const actor = await readWorkspaceScope(tx, orgId, userId);
  const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId));
  const accessible = [...actor.managedTeamIds, ...(actor.teamId ? [actor.teamId] : [])];
  const teamRows = await tx
    .select({ team: teams, limit: limits })
    .from(teams)
    .leftJoin(limits, and(eq(limits.teamId, teams.id), eq(limits.orgId, orgId)))
    .where(
      and(
        eq(teams.orgId, orgId),
        isNull(teams.archivedAt),
        actor.manager ? undefined : inArray(teams.id, accessible),
      ),
    )
    .orderBy(teams.name);
  const managed = actor.manager ? teamRows.map((r) => r.team.id) : actor.managedTeamIds;
  const commitments = await teamCommitments(tx, orgId, managed);
  const assignments = await tx
    .select({ memberId: members.id, teamId: admins.teamId })
    .from(admins)
    .innerJoin(
      members,
      and(
        eq(members.orgId, admins.orgId),
        eq(members.id, admins.orgMemberId),
        eq(members.membershipGeneration, admins.generation),
        eq(members.status, 'active'),
      ),
    )
    .where(and(eq(admins.orgId, orgId), isNull(admins.revokedAt)));
  const rows = await tx
    .select({
      member: members,
      teamId: teams.id,
      name: sql<string>`coalesce(${users.fullName},${users.username},${members.id})`,
      budget: {
        id: budgets.id,
        grantRevision: budgets.grantRevision,
        ledgerEpoch: budgets.ledgerEpoch,
        periodAmountMicroUsd: budgets.periodAmountMicroUsd,
        reservedMicroUsd: budgets.reservedMicroUsd,
        pendingPeriodAmountMicroUsd: budgets.pendingPeriodAmountMicroUsd,
        renewalAmountMicroUsd: budgets.renewalAmountMicroUsd,
        baseAmountMicroUsd: budgets.baseAmountMicroUsd,
        temporaryMicroUsd: budgets.temporaryMicroUsd,
        period: budgets.period,
        settledUsageMicroUsd: budgets.settledUsageMicroUsd,
        heldMicroUsd: budgets.heldMicroUsd,
        nextRenewalAt: budgets.nextRenewalAt,
      },
    })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .leftJoin(links, eq(links.orgMemberId, members.id))
    .leftJoin(
      teams,
      and(eq(teams.id, links.teamId), eq(teams.orgId, orgId), isNull(teams.archivedAt)),
    )
    .leftJoin(
      budgets,
      and(
        eq(budgets.orgId, orgId),
        eq(budgets.orgMemberId, members.id),
        ne(budgets.renewalStatus, 'settled'),
      ),
    )
    .where(
      and(
        eq(members.status, 'active'),
        eq(members.orgId, orgId),
        actor.manager ? undefined : or(eq(members.id, actor.id), inArray(teams.id, managed)),
      ),
    )
    .orderBy(members.id);
  const adminIds = new Set(assignments.map((a) => a.memberId));
  const visible = rows.map(({ member: m, teamId, name, budget: b }) => ({
    id: m.id,
    name,
    teamId,
    role: m.role,
    generation: m.membershipGeneration,
    grant: actor.manager ? grantIdentity(b, m.membershipGeneration) : null,
    amount: b ? currentCycleLimitMicroUsd(b) : 0,
    next:
      b?.pendingPeriodAmountMicroUsd || b?.renewalAmountMicroUsd || b?.periodAmountMicroUsd || 0,
    base: b?.baseAmountMicroUsd ?? null,
    temporary: b?.temporaryMicroUsd ?? 0,
    prepaid: b?.pendingPeriodAmountMicroUsd ?? 0,
    period: b?.period ?? null,
    // Cycle totals follow a member across team transfers. Only usage reports
    // can attribute spend to the team that authorized each call.
    spent: actor.manager || actor.id === m.id ? (b?.settledUsageMicroUsd ?? 0) : null,
    held: actor.manager || actor.id === m.id ? (b?.heldMicroUsd ?? 0) : null,
    renewal: b?.nextRenewalAt?.toISOString() ?? null,
    teamAdmin: adminIds.has(m.id),
  }));
  const delegated = teamRows
    .filter((t) => t.limit?.delegate && t.limit.cap !== null && managed.includes(t.team.id))
    .map((t) => t.team.id);
  const reviewers = visible
    .filter((m) => m.teamId && delegated.includes(m.teamId) && m.role === 'member' && !m.teamAdmin)
    .map((m) => m.id);
  const reqs = await tx
    .select({ r: requests })
    .from(requests)
    .innerJoin(
      members,
      and(
        eq(members.id, requests.orgMemberId),
        eq(members.orgId, orgId),
        eq(members.status, 'active'),
        eq(members.membershipGeneration, requests.generation),
      ),
    )
    .where(
      and(
        eq(requests.orgId, orgId),
        actor.manager
          ? undefined
          : or(
              eq(requests.orgMemberId, actor.id),
              and(
                inArray(requests.orgMemberId, reviewers),
                inArray(requests.teamId, delegated),
                eq(requests.status, 'pending'),
              ),
            ),
      ),
    )
    .orderBy(desc(requests.createdAt));
  const notices = await tx
    .select({
      event: orgNotices.eventId,
      id: orgNotices.id,
      kind: orgNotices.kind,
      createdAt: orgNotices.createdAt,
    })
    .from(orgNotices)
    .where(
      and(
        eq(orgNotices.orgId, orgId),
        eq(orgNotices.orgMemberId, actor.id),
        eq(orgNotices.generation, actor.generation),
        actor.manager
          ? undefined
          : sql`${orgNotices.kind} NOT IN ('reportWeekly','reportMonthly','reportBalance')`,
      ),
    )
    .orderBy(desc(orgNotices.createdAt))
    .limit(50);
  const history = actor.manager
    ? await tx
        .select()
        .from(orgAuditLogs)
        .where(eq(orgAuditLogs.orgId, orgId))
        .orderBy(desc(orgAuditLogs.createdAt))
        .limit(100)
    : [];
  const [activeAssistant] = actor.manager
    ? await tx
        .select({ id: orgAssistants.id })
        .from(orgAssistants)
        .where(and(eq(orgAssistants.orgId, orgId), eq(orgAssistants.status, 'active')))
        .limit(1)
    : [];
  const closed = actor.manager
    ? await tx
        .select({ cycle: cycles })
        .from(cycles)
        .innerJoin(
          members,
          and(
            eq(members.orgId, orgId),
            eq(members.id, cycles.orgMemberId),
            eq(members.status, 'active'),
            eq(members.membershipGeneration, cycles.generation),
          ),
        )
        .where(eq(cycles.orgId, orgId))
        .orderBy(desc(cycles.closedAt))
        .limit(200)
    : [];
  const settings = actor.manager ? org.alertSettings : null;
  return {
    ...actor,
    hasConfiguredAssistant: Boolean(activeAssistant),
    wallet: actor.manager ? org.walletBalanceMicroUsd : null,
    zone: org.reportingTimeZone,
    notice: org.privacyNoticeVersion,
    alerts: {
      weekly: !!settings?.weekly,
      monthly: !!settings?.monthly,
      balance: !!settings?.balance,
    },
    cycles: closed.map(({ cycle: c }) => ({
      orgMemberId: c.orgMemberId,
      epoch: c.epoch,
      funded: c.funded,
      spent: c.spent,
      held: c.held,
      refund: c.refund,
      endsAt: c.endsAt?.toISOString() ?? null,
    })),
    members: visible,
    audit: history.map(({ id, actorId, action, targetId, createdAt }) => ({
      id,
      actorId,
      action,
      targetId,
      createdAt: createdAt.toISOString(),
    })),
    notices: notices.map(({ event, ...n }) => ({
      ...n,
      reportEnd: /^report:(weekly|monthly):[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(event)
        ? event.slice(-10)
        : null,
      createdAt: n.createdAt.toISOString(),
    })),
    requests: reqs.map(({ r }) => ({
      id: r.id,
      orgMemberId: r.orgMemberId,
      teamId: r.teamId,
      kind: r.kind,
      rate: r.rate,
      requested: r.requested,
      status:
        ['pending', 'escalated'].includes(r.status) && r.expiresAt.getTime() <= Date.now()
          ? 'expired'
          : r.status,
      expiresAt: r.expiresAt.toISOString(),
      approved: r.approved,
      reason: r.reason,
      decisionReason: r.decisionReason,
    })),
    teams: teamRows.map(({ team: t, limit }) => {
      const allowed = managed.includes(t.id);
      const l = allowed ? limit : null;
      return {
        id: t.id,
        name: t.name,
        slug: t.slug,
        isDefault: t.isDefault,
        seats: l?.seats ?? null,
        cap: l?.cap ?? null,
        delegate: l?.delegate ?? false,
        defaultAmount: l?.defaultAmount ?? null,
        defaultPeriod: l?.defaultPeriod ?? null,
        teamType: l?.teamType ?? null,
        revision: l?.revision ?? 0,
        adminIds: allowed
          ? assignments.filter((a) => a.teamId === t.id).map((a) => a.memberId)
          : [],
        committed: allowed ? (commitments.get(t.id) ?? 0) : 0,
      };
    }),
  };
}
