import { createHash } from 'node:crypto';

import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  memberBudgets as budgets,
  organizationMembers as members,
  organizations,
  organizationTeamMembers as links,
  orgEditPreviews as previews,
  orgNotices,
  orgTeamLimits as limits,
} from '../../schemas/aicoOrganization';
import type { LobeChatDatabase, Transaction } from '../../type';
import { OrganizationModel } from '../organization';
import { audit, requireManager } from './governance';
import { checkSelf, withActor } from './workspace';

type Edit = {
  orgId: string;
  memberIds: string[];
  teamId?: string;
  amount?: number;
  period?: 'daily' | 'weekly' | 'monthly';
  preview?: string;
  confirmSelf?: boolean;
  reason?: string;
};
async function wallet(tx: Transaction, orgId: string) {
  const [org] = await tx
    .select({ balance: organizations.walletBalanceMicroUsd })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  return org.balance;
}

export async function editWorkspace(db: LobeChatDatabase, userId: string, input: Edit) {
  const { orgId, teamId, amount, period, preview } = input;
  const ids = [...new Set(input.memberIds)].sort();
  if (
    !ids.length ||
    ids.length !== input.memberIds.length ||
    (teamId ? amount !== undefined || period !== undefined : !amount || !period)
  )
    throw new Error('INVALID_EDIT');
  return withActor(
    db,
    orgId,
    userId,
    ids,
    async (tx, actor) => {
      requireManager(actor);
      const operation = JSON.stringify({ amount, ids, period, teamId });
      const identity = { orgId, orgMemberId: actor.id, generation: actor.generation };
      const [prior] = preview
        ? await tx
            .select()
            .from(previews)
            .where(
              and(
                eq(previews.id, preview),
                eq(previews.orgId, orgId),
                eq(previews.orgMemberId, actor.id),
                eq(previews.generation, actor.generation),
                eq(previews.operation, operation),
              ),
            )
            .for('update')
        : [];
      if (preview && !prior) throw new Error('STALE_PREVIEW');
      if (prior?.appliedAt)
        return {
          preview: prior.id,
          count: ids.length,
          walletDelta: prior.walletDelta,
          expiresAt: prior.expiresAt.toISOString(),
        };
      const rows = await tx
        .select({
          id: members.id,
          generation: members.membershipGeneration,
          role: members.role,
          team: links.teamId,
          revision: budgets.grantRevision,
          epoch: budgets.ledgerEpoch,
          budget: budgets.id,
          held: budgets.heldMicroUsd,
          spent: budgets.settledUsageMicroUsd,
          status: budgets.renewalStatus,
          amount: budgets.periodAmountMicroUsd,
          pending: budgets.pendingPeriodAmountMicroUsd,
          period: budgets.period,
          active: budgets.isActive,
          ends: budgets.currentPeriodEnd,
        })
        .from(members)
        .innerJoin(links, eq(links.orgMemberId, members.id))
        .leftJoin(budgets, and(eq(budgets.orgMemberId, members.id), eq(budgets.orgId, orgId)))
        .where(
          and(eq(members.orgId, orgId), eq(members.status, 'active'), inArray(members.id, ids)),
        )
        .orderBy(members.id);
      if (rows.length !== ids.length) throw new Error('STALE_MEMBERSHIP');
      if (
        !teamId &&
        rows.some(
          (r) =>
            r.status &&
            r.status !== 'settled' &&
            (r.status !== 'active' || !r.active || (r.ends && r.ends.getTime() <= Date.now())),
        )
      )
        throw new Error('STALE_GRANT');
      const revisions = await tx
        .select({ id: limits.teamId, version: limits.revision })
        .from(limits)
        .where(eq(limits.orgId, orgId))
        .orderBy(limits.teamId);
      const before = await wallet(tx, orgId);
      const digest = createHash('sha256')
        .update(JSON.stringify({ identity, role: actor.role, operation, rows, revisions, before }))
        .digest('hex');
      if (prior && (prior.digest !== digest || prior.expiresAt.getTime() <= Date.now()))
        throw new Error('STALE_PREVIEW');
      const change = async (inner: Transaction, source: string) => {
        const model = new OrganizationModel(inner);
        for (const row of rows) {
          if (teamId)
            await model.assignMemberToTeam({
              orgId,
              orgMemberId: row.id,
              teamId,
              actorUserId: userId,
            });
          else if (amount && period) {
            await model.allocateMemberCredit({
              orgId,
              orgMemberId: row.id,
              createdByUserId: userId,
              period,
              periodAmountMicroUsd: amount,
              sourceId: source + ':' + row.id,
            });
            await audit(
              inner,
              orgId,
              actor.id,
              actor.id === row.id ? 'self-grant' : 'grant',
              row.id,
              row.team,
            );
            await inner.insert(orgNotices).values({
              orgId,
              orgMemberId: row.id,
              generation: row.generation,
              eventId: source,
              kind: 'assigned',
            });
          }
        }
        return (await wallet(inner, orgId)) - before;
      };
      if (prior) {
        if (!teamId && ids.includes(actor.id))
          await checkSelf(tx, actor, orgId, input.confirmSelf, input.reason);
        const [used] = await tx
          .update(previews)
          .set({
            appliedAt: sql`clock_timestamp()`,
            selfReason: !teamId && ids.includes(actor.id) ? input.reason : null,
          })
          .where(
            and(
              eq(previews.id, prior.id),
              isNull(previews.appliedAt),
              sql`${previews.expiresAt}>clock_timestamp()`,
            ),
          )
          .returning();
        if (!used) throw new Error('STALE_PREVIEW');
        const walletDelta = await change(tx, prior.id);
        if (walletDelta !== prior.walletDelta) throw new Error('STALE_PREVIEW');
        return {
          preview: prior.id,
          count: ids.length,
          walletDelta,
          expiresAt: prior.expiresAt.toISOString(),
        };
      }
      // Run the same financial code in a savepoint. No network work occurs in
      // change(), and only the server-side preview survives this rollback.
      const rollback = new Error('PREVIEW_COMPLETE');
      let walletDelta = 0;
      try {
        await tx.transaction(async (inner) => {
          walletDelta = await change(inner, crypto.randomUUID());
          throw rollback;
        });
      } catch (error) {
        if (error !== rollback) throw error;
      }
      const expiresAt = new Date(Date.now() + 300000);
      const [saved] = await tx
        .insert(previews)
        .values({ ...identity, operation, digest, expiresAt, walletDelta })
        .returning();
      return {
        preview: saved.id,
        count: ids.length,
        walletDelta,
        expiresAt: expiresAt.toISOString(),
      };
    },
    teamId ? [teamId] : [],
  );
}
