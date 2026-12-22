import { createHash } from 'node:crypto';

import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  organizationMembers as members,
  organizationTeamAdmins as admins,
  orgBudgetRequests as requests,
  orgNotices,
  orgTeamLimits as limits,
} from '../../schemas/aicoOrganization';
import type { LobeChatDatabase, Transaction } from '../../type';
import { isProductBudgetPeriod } from '../../utils/aicoMoney';
import { OrganizationModel } from '../organization';
import { audit, notifyManagers, readWorkspaceScope, type WorkspaceScope } from './governance';
import { checkSelf, ordinaryTarget, targetScope, withActor } from './workspace';

export const stepAmount = (base: number, rate: number) => {
  if (!Number.isSafeInteger(base) || base <= 0 || ![25, 50, 100].includes(rate))
    throw new Error('INVALID_AMOUNT');
  const requested = Number((BigInt(base) * BigInt(rate) + 50n) / 100n);
  if (!requested) throw new Error('EXACT_AMOUNT_REQUIRED');
  return requested;
};
const open = inArray(requests.status, ['pending', 'escalated']);
export async function expireRequests(db: LobeChatDatabase, orgId?: string) {
  await db
    .update(requests)
    .set({ status: 'expired', decidedAt: sql`clock_timestamp()` })
    .where(
      and(
        open,
        orgId ? eq(requests.orgId, orgId) : undefined,
        sql`${requests.expiresAt}<=clock_timestamp()`,
      ),
    );
}
async function delegates(tx: Transaction, orgId: string, actor: WorkspaceScope) {
  if (actor.manager || actor.managedTeamIds.length || !actor.teamId) return [];
  return tx
    .select({ orgMemberId: admins.orgMemberId, generation: admins.generation })
    .from(admins)
    .innerJoin(
      limits,
      and(
        eq(limits.teamId, admins.teamId),
        eq(limits.orgId, orgId),
        eq(limits.delegate, true),
        sql`${limits.cap} is not null`,
      ),
    )
    .innerJoin(
      members,
      and(
        eq(members.orgId, orgId),
        eq(members.id, admins.orgMemberId),
        eq(members.status, 'active'),
        eq(members.membershipGeneration, admins.generation),
      ),
    )
    .where(and(eq(admins.orgId, orgId), eq(admins.teamId, actor.teamId), isNull(admins.revokedAt)));
}

export async function requestQuota(
  db: LobeChatDatabase,
  userId: string,
  input: { orgId: string; rate?: number; reason?: string },
) {
  const { orgId, rate, reason } = input;
  const me = await readWorkspaceScope(db, orgId, userId);
  return withActor(db, orgId, userId, [me.id], async (tx, actor) => {
    if (!actor.teamId || me.id !== actor.id || actor.generation !== me.generation)
      throw new Error('STALE_MEMBERSHIP');
    await expireRequests(tx, orgId);
    const [existing] = await tx
      .select()
      .from(requests)
      .where(
        and(
          eq(requests.orgId, orgId),
          eq(requests.orgMemberId, actor.id),
          eq(requests.generation, actor.generation),
          open,
        ),
      );
    if (existing) throw new Error('REQUEST_PENDING');
    const grant = await new OrganizationModel(tx).getMemberBudgetForOrg({
      orgId,
      orgMemberId: actor.id,
    });
    const b =
      grant?.renewalStatus === 'settled' ||
      (grant?.baseAmountMicroUsd === 0 && grant.periodAmountMicroUsd === 0 && !grant.pendingPeriod)
        ? undefined
        : grant;
    if (
      b &&
      (!b.isActive ||
        b.renewalStatus !== 'active' ||
        !isProductBudgetPeriod(b.period) ||
        !b.baseAmountMicroUsd ||
        !b.currentPeriodEnd)
    )
      throw new Error('REVIEW_GRANT');
    if (!!b !== (rate !== undefined)) throw new Error('INVALID_REQUEST');
    const expiresAt = b?.currentPeriodEnd ?? new Date(Date.now() + 14 * 86400000);
    if (expiresAt.getTime() <= Date.now()) throw new Error('REQUEST_EXPIRED');
    const [r] = await tx
      .insert(requests)
      .values({
        orgId,
        orgMemberId: actor.id,
        generation: actor.generation,
        teamId: actor.teamId,
        reason,
        kind: b ? 'increase' : 'initial',
        expiresAt,
        budgetId: b?.id,
        epoch: b?.ledgerEpoch,
        base: b?.baseAmountMicroUsd,
        rate,
        requested: b && rate ? stepAmount(Number(b.baseAmountMicroUsd), rate) : null,
      })
      .returning();
    const reviewers = await delegates(tx, orgId, actor);
    if (reviewers.length)
      await tx
        .insert(orgNotices)
        .values(reviewers.map((d) => ({ ...d, orgId, eventId: r.id, kind: 'request' })))
        .onConflictDoNothing();
    else await notifyManagers(tx, orgId, r.id, 'request');
    await audit(tx, orgId, actor.id, 'request', r.id, r.teamId);
    return { id: r.id };
  });
}

type Decision = {
  orgId: string;
  requestId: string;
  decision: 'cancel' | 'approve' | 'reject' | 'escalate';
  amount?: number;
  period?: 'daily' | 'weekly' | 'monthly';
  permanent?: boolean;
  reason?: string;
  confirmSelf?: boolean;
};
export async function decideQuota(db: LobeChatDatabase, userId: string, input: Decision) {
  const { orgId, requestId, decision } = input;
  const where = and(eq(requests.id, requestId), eq(requests.orgId, orgId));
  const [hint] = await db.select({ id: requests.orgMemberId }).from(requests).where(where);
  if (!hint) throw new Error('REQUEST_UNAVAILABLE');
  return withActor(db, orgId, userId, [hint.id], async (tx, actor) => {
    const [r] = await tx.select().from(requests).where(where).for('update');
    if (!r || r.orgMemberId !== hint.id) throw new Error('REQUEST_UNAVAILABLE');
    const target = await targetScope(tx, {
      orgId,
      memberId: r.orgMemberId,
      generation: r.generation,
    });
    if (target.teamId !== r.teamId) throw new Error('STALE_MEMBERSHIP');
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          actor.id,
          actor.generation,
          decision,
          input.amount,
          input.period,
          !!input.permanent,
          !!input.confirmSelf,
          input.reason,
        ]),
      )
      .digest('hex');
    if (!['pending', 'escalated'].includes(r.status)) {
      if (
        r.reviewerId === actor.id &&
        r.decisionFingerprint === fingerprint &&
        (actor.manager || actor.id === target.id || ordinaryTarget(actor, target))
      )
        return { status: r.status };
      throw new Error('REQUEST_UNAVAILABLE');
    }
    if (decision === 'cancel') {
      if (actor.id !== target.id) throw new Error('REQUEST_UNAVAILABLE');
    } else if (!actor.manager) {
      if (
        !ordinaryTarget(actor, target) ||
        r.status !== 'pending' ||
        !(await delegates(tx, orgId, target)).some((d) => d.orgMemberId === actor.id)
      )
        throw new Error('REQUEST_UNAVAILABLE');
      if (input.permanent) throw new Error('ESCALATION_REQUIRED');
    } else if (target.id === actor.id && decision === 'approve')
      await checkSelf(tx, actor, orgId, input.confirmSelf, input.reason);
    const status = (
      {
        approve: 'approved',
        cancel: 'cancelled',
        escalate: 'escalated',
        reject: 'rejected',
      } as const
    )[decision];
    if (decision === 'escalate' && (actor.manager || r.status !== 'pending'))
      throw new Error('REQUEST_UNAVAILABLE');
    const amount = decision === 'approve' ? (input.amount ?? r.requested) : null;
    const [changed] = await tx
      .update(requests)
      .set({
        status,
        decisionReason: input.reason,
        decisionFingerprint: fingerprint,
        decidedAt: new Date(),
        reviewerId: actor.id,
        approved: amount,
      })
      .where(and(where, open, sql`${requests.expiresAt}>clock_timestamp()`))
      .returning();
    if (!changed) throw new Error('REQUEST_UNAVAILABLE');
    if (decision === 'approve') {
      if (
        !amount ||
        amount <= 0 ||
        !Number.isSafeInteger(amount) ||
        (r.requested !== null && amount > r.requested)
      )
        throw new Error('INVALID_AMOUNT');
      const model = new OrganizationModel(tx);
      const grant = await model.getMemberBudgetForOrg({ orgId, orgMemberId: r.orgMemberId });
      const b =
        grant?.renewalStatus === 'settled' ||
        (grant?.baseAmountMicroUsd === 0 &&
          grant.periodAmountMicroUsd === 0 &&
          !grant.pendingPeriod)
          ? undefined
          : grant;
      if (
        (b?.id ?? null) !== r.budgetId ||
        (b?.ledgerEpoch ?? null) !== r.epoch ||
        (b?.baseAmountMicroUsd ?? null) !== r.base ||
        (b && input.period && input.period !== b.period)
      )
        throw new Error('STALE_GRANT');
      const period = b?.period ?? input.period;
      if (!period || !isProductBudgetPeriod(period)) throw new Error('INVALID_PERIOD');
      try {
        await model.allocateMemberCredit({
          orgId,
          orgMemberId: r.orgMemberId,
          createdByUserId: userId,
          periodAmountMicroUsd: amount,
          period,
          sourceId: r.id,
          increase: b ? (input.permanent ? 'permanent' : 'temporary') : undefined,
        });
      } catch (error) {
        if (
          !actor.manager &&
          error instanceof Error &&
          error.message === 'INSUFFICIENT_ORG_BALANCE'
        )
          throw new Error('ESCALATION_REQUIRED', { cause: error });
        throw error;
      }
    }
    if (decision === 'escalate') await notifyManagers(tx, orgId, r.id, status);
    await tx
      .insert(orgNotices)
      .values({
        orgId,
        orgMemberId: r.orgMemberId,
        generation: r.generation,
        eventId: r.id,
        kind: status,
      })
      .onConflictDoNothing();
    await audit(tx, orgId, actor.id, status, r.id, r.teamId);
    return { status };
  });
}
