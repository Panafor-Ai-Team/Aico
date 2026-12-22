import { and, eq, sql } from 'drizzle-orm';

import {
  aicoKeyOutbox,
  type MemberBudgetItem,
  memberBudgets,
  organizationMembers,
  organizations,
  organizationTeamMembers,
  orgGrantEvents,
  walletTransactions,
} from '../../schemas/aicoOrganization';
import type { LobeChatDatabase } from '../../type';
import {
  type BudgetPeriod,
  isBudgetPeriod,
  isProductBudgetPeriod,
  periodToOpenRouterLimitReset,
} from '../../utils/aicoMoney';
import type { OrganizationModel } from '../organization';
import { cancelRequests, checkCapacity } from './governance';
import { lockAdministration } from './teamLifecycle';
/**
 * Postgres unique_violation. Drizzle wraps driver errors in a `Failed query:`
 * Error and hangs the original off `cause`, so the code is not always on the
 * error we are handed.
 */
export const isUniqueConstraintViolation = (error: unknown): boolean => {
  let current = error;
  for (let depth = 0; current && typeof current === 'object' && depth < 5; depth += 1) {
    if ((current as { code?: string }).code === '23505') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
};

/**
 * UTC period-window computation — intentionally duplicated (not imported)
 * from `apps/server/src/services/aico/periodBoundaries.ts`: the database
 * package cannot depend on app-level server code. Keep this in lockstep with
 * that file. OpenRouter resets periodic key limits at midnight UTC
 * (weeks = Monday 00:00 UTC → Sunday) — never Iran-local midnight.
 */
const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

const startOfUtcDay = (d: Date): Date =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));

const startOfUtcWeekMonday = (d: Date): Date => {
  const day = startOfUtcDay(d);
  const mondayOffset = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - mondayOffset * DAY_MS);
};

const startOfUtcMonth = (d: Date): Date =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0));

interface PeriodWindow {
  end: Date;
  nextRenewalAt: Date;
  start: Date;
}

const computePeriodWindow = (period: BudgetPeriod, now = new Date()): PeriodWindow => {
  switch (period) {
    case 'daily': {
      const start = startOfUtcDay(now);
      const end = new Date(start.getTime() + DAY_MS);
      return { end, nextRenewalAt: end, start };
    }
    case 'weekly': {
      const start = startOfUtcWeekMonday(now);
      const end = new Date(start.getTime() + 7 * DAY_MS);
      return { end, nextRenewalAt: end, start };
    }
    case 'monthly': {
      const start = startOfUtcMonth(now);
      const end = new Date(
        Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1, 0, 0, 0, 0),
      );
      return { end, nextRenewalAt: end, start };
    }
    case 'total': {
      // No automatic reset — treat as open-ended until manually settled/revoked.
      const start = now;
      const end = new Date(Date.UTC(9999, 0, 1, 0, 0, 0, 0));
      return { end, nextRenewalAt: end, start };
    }
    default: {
      const _exhaustive: never = period;
      throw new Error(`UNKNOWN_PERIOD:${_exhaustive}`);
    }
  }
};

/**
 * Sets (or creates) a member's period budget cap from the org wallet.
 * Does not call OpenRouter — caller provisions/updates the key.
 *
 * Product rules (AICO-140):
 * - New allocates must use daily|weekly|monthly (`total` is legacy-only).
 * - Same period → **set/replace** the recurring cap (debit/credit delta only).
 * - Mid-period decrease clamps to max(requested, settledUsage).
 * - Different period → queue via pending*; prepaid once (renewal must not re-debit).
 *
 * Money-safety: wallet moves use compare-and-swap so concurrent writers cannot
 * overspend the org wallet.
 */
export const allocate = async (
  db: LobeChatDatabase,
  model: OrganizationModel,
  params: {
    increase?: 'permanent' | 'temporary';
    sourceId?: string;
    createdByUserId: string;
    /** Optional client idempotency key — unique in wallet_transactions.gateway_ref_id (FIN-003). */
    idempotencyKey?: string;
    orgId: string;
    orgMemberId: string;
    period: BudgetPeriod;
    periodAmountMicroUsd: number;
  },
) => {
  if (!isBudgetPeriod(params.period)) throw new Error('INVALID_PERIOD');
  if (!isProductBudgetPeriod(params.period)) throw new Error('PERIOD_NOT_ALLOWED');
  if (!Number.isInteger(params.periodAmountMicroUsd) || params.periodAmountMicroUsd <= 0) {
    throw new Error('AMOUNT_MUST_BE_POSITIVE_INTEGER_MICRO_USD');
  }
  if (params.periodAmountMicroUsd > Number.MAX_SAFE_INTEGER) {
    throw new Error('AMOUNT_TOO_LARGE');
  }

  // The transaction already committed under this key (a retry, or the winner
  // of a race): return what it produced. A key belongs to one member of one
  // org — reusing it for another is a client bug, never a replay.
  const replay = async () => {
    if (!params.idempotencyKey) return null;
    const existingTx = await db.query.walletTransactions.findFirst({
      where: eq(walletTransactions.gatewayRefId, params.idempotencyKey),
    });
    if (!existingTx) return null;
    if (
      existingTx.type !== 'allocate' ||
      existingTx.orgId !== params.orgId ||
      existingTx.orgMemberId !== params.orgMemberId ||
      existingTx.createdByUserId !== params.createdByUserId ||
      existingTx.metadata?.requestedPeriod !== params.period ||
      existingTx.metadata?.requestedPeriodAmountMicroUsd !== params.periodAmountMicroUsd ||
      (existingTx.metadata?.increase ?? undefined) !== params.increase
    ) {
      throw new Error('IDEMPOTENCY_KEY_CONFLICT');
    }
    const organization = await model.getById(params.orgId);
    if (!organization) throw new Error('ORG_NOT_FOUND');
    const budget = await model.getMemberBudgetForOrg({
      orgId: params.orgId,
      orgMemberId: params.orgMemberId,
    });
    if (!budget) throw new Error('BUDGET_NOT_FOUND');
    return { budget, organization, transaction: existingTx };
  };

  const replayed = await replay();
  if (replayed) return replayed;

  const apply = () =>
    db.transaction(async (tx) => {
      await lockAdministration(tx, params.orgId);
      // Usage settlement also locks the budget before the organization. Read
      // eligibility after any wait and keep it stable through the wallet write.
      const [existing] = await tx
        .select()
        .from(memberBudgets)
        .where(
          and(
            eq(memberBudgets.orgMemberId, params.orgMemberId),
            eq(memberBudgets.orgId, params.orgId),
          ),
        )
        .for('update')
        .limit(1);
      const [org] = await tx
        .select({ status: organizations.status })
        .from(organizations)
        .where(eq(organizations.id, params.orgId))
        .for('update')
        .limit(1);
      if (!org) throw new Error('ORG_NOT_FOUND');
      if (org.status !== 'active') throw new Error('ORG_NOT_ACTIVE');

      const [member] = await tx
        .select({
          generation: organizationMembers.membershipGeneration,
          status: organizationMembers.status,
          userId: organizationMembers.userId,
        })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.id, params.orgMemberId),
            eq(organizationMembers.orgId, params.orgId),
          ),
        )
        .for('update')
        .limit(1);
      if (!member) throw new Error('MEMBER_NOT_FOUND');
      if (existing?.renewalStatus === 'reclaim_pending') throw new Error('RECLAIM_PENDING');
      if (member.status !== 'active') {
        throw new Error('MEMBER_NOT_ACTIVE');
      }

      const window = computePeriodWindow(params.period);
      const openrouterLimitReset = periodToOpenRouterLimitReset(params.period);

      let budget: MemberBudgetItem;
      /** Net wallet debit (>0) or credit via negative tracked separately for ledger. */
      let walletDebitMicroUsd = 0;
      let walletCreditMicroUsd = 0;

      const applyWalletDebit = async (amount: number) => {
        if (amount <= 0) return;
        const [updatedOrg] = await tx
          .update(organizations)
          .set({
            walletBalanceMicroUsd: sql`${organizations.walletBalanceMicroUsd} - ${amount}`,
          })
          .where(
            and(
              eq(organizations.id, params.orgId),
              sql`${organizations.walletBalanceMicroUsd} >= ${amount}`,
            ),
          )
          .returning();
        if (!updatedOrg) throw new Error('INSUFFICIENT_ORG_BALANCE');
        walletDebitMicroUsd += amount;
      };

      const applyWalletCredit = async (amount: number) => {
        if (amount <= 0) return;
        await tx
          .update(organizations)
          .set({
            walletBalanceMicroUsd: sql`${organizations.walletBalanceMicroUsd} + ${amount}`,
          })
          .where(eq(organizations.id, params.orgId));
        walletCreditMicroUsd += amount;
      };

      if (
        params.increase &&
        (!existing ||
          existing.period !== params.period ||
          existing.renewalStatus !== 'active' ||
          !existing.isActive ||
          !existing.currentPeriodEnd ||
          existing.currentPeriodEnd.getTime() <= Date.now() ||
          !existing.baseAmountMicroUsd ||
          (params.increase === 'permanent' && existing.pendingPeriod))
      )
        throw new Error('STALE_GRANT');
      if (!existing) {
        await applyWalletDebit(params.periodAmountMicroUsd);
        [budget] = await tx
          .insert(memberBudgets)
          .values({
            currentPeriodEnd: window.end,
            currentPeriodStart: window.start,
            nextRenewalAt: window.nextRenewalAt,
            openrouterLimitReset,
            orgId: params.orgId,
            orgMemberId: params.orgMemberId,
            period: params.period,
            periodAmountMicroUsd: params.periodAmountMicroUsd,
            renewalAmountMicroUsd: null,
            renewalStatus: 'active',
            reservedMicroUsd: params.periodAmountMicroUsd,
          })
          .returning();
      } else if (existing.renewalStatus === 'settled') {
        // R7 (2026-10): a revoke or reclaim settled this budget and refunded what
        // the closed cycle left. Re-allocating starts a clean cycle: the closed
        // cycle's usage, checkpoint and holds stay with it (holds placed then
        // carry the old epoch, so their settle cannot charge this cycle), and
        // the stale window would otherwise collide with a funded renewal batch.
        // Carrying the old usage forward debited the org for it a second time
        // and could leave the member with no spendable headroom at all.
        const previousPending = Number(existing.pendingPeriodAmountMicroUsd ?? 0);
        if (previousPending > 0) {
          await applyWalletCredit(previousPending);
        }
        const previousCap = Math.max(0, Number(existing.periodAmountMicroUsd ?? 0));
        const delta = params.periodAmountMicroUsd - previousCap;
        if (delta > 0) {
          await applyWalletDebit(delta);
        } else if (delta < 0) {
          await applyWalletCredit(-delta);
        }

        [budget] = await tx
          .update(memberBudgets)
          .set({
            billedUsageBeforeBaselineMicroUsd: 0,
            currentPeriodEnd: window.end,
            currentPeriodStart: window.start,
            heldMicroUsd: 0,
            isActive: true,
            ledgerEpoch: sql`${memberBudgets.ledgerEpoch} + 1`,
            nextRenewalAt: window.nextRenewalAt,
            openHolds: 0,
            openrouterLimitReset,
            pendingPeriod: null,
            pendingPeriodAmountMicroUsd: null,
            period: params.period,
            periodAmountMicroUsd: params.periodAmountMicroUsd,
            renewalAmountMicroUsd: null,
            renewalStatus: 'active',
            reservedMicroUsd: params.periodAmountMicroUsd,
            settledUsageMicroUsd: 0,
            usageBaselineMicroUsd: 0,
          })
          .where(eq(memberBudgets.id, existing.id))
          .returning();
      } else if (params.increase) {
        const delta = params.periodAmountMicroUsd;
        const permanent = params.increase === 'permanent';
        const base = Number(existing.baseAmountMicroUsd) + (permanent ? delta : 0);
        const temporary = Number(existing.temporaryMicroUsd ?? 0) + (permanent ? 0 : delta);
        const funded = existing.periodAmountMicroUsd + delta;
        if (
          !Number.isSafeInteger(existing.reservedMicroUsd + delta) ||
          !Number.isSafeInteger(funded)
        )
          throw new Error('AMOUNT_TOO_LARGE');
        await applyWalletDebit(delta);
        [budget] = await tx
          .update(memberBudgets)
          .set({
            baseAmountMicroUsd: base,
            temporaryMicroUsd: temporary,
            periodAmountMicroUsd: funded,
            renewalAmountMicroUsd: permanent
              ? base
              : (existing.renewalAmountMicroUsd ?? existing.baseAmountMicroUsd),
            reservedMicroUsd: existing.reservedMicroUsd + delta,
          })
          .where(eq(memberBudgets.id, existing.id))
          .returning();
      } else if (existing.period === params.period) {
        // Same period: set/replace cap. Clear any queued period change first.
        const previousPending = Number(existing.pendingPeriodAmountMicroUsd ?? 0);
        if (previousPending > 0) {
          await applyWalletCredit(previousPending);
        }

        const oldCap = Number(existing.periodAmountMicroUsd ?? 0);
        // Open ledger holds count as consumed: they may still be spent.
        const consumed =
          Math.max(0, Number(existing.settledUsageMicroUsd ?? 0)) +
          Math.max(0, Number(existing.heldMicroUsd ?? 0));
        // Decrease cannot go below already-consumed spend this cycle — but
        // the floored cap must not become next cycle's amount either.
        // Carry the requested amount as the renewal amount so the next
        // cycle funds what the manager asked for, not what was already
        // spent this cycle (QA M04).
        const effectiveCap = Math.max(
          params.periodAmountMicroUsd + (existing.temporaryMicroUsd ?? 0),
          consumed,
        );
        const delta = effectiveCap - oldCap;

        if (delta > 0) {
          await applyWalletDebit(delta);
        } else if (delta < 0) {
          await applyWalletCredit(-delta);
        }

        [budget] = await tx
          .update(memberBudgets)
          .set({
            currentPeriodEnd: existing.currentPeriodEnd ?? window.end,
            currentPeriodStart: existing.currentPeriodStart ?? window.start,
            isActive: true,
            nextRenewalAt: existing.nextRenewalAt ?? window.nextRenewalAt,
            openrouterLimitReset,
            pendingPeriod: null,
            pendingPeriodAmountMicroUsd: null,
            periodAmountMicroUsd: effectiveCap,
            renewalAmountMicroUsd:
              params.periodAmountMicroUsd < effectiveCap ? params.periodAmountMicroUsd : null,
            renewalStatus: 'active',
            // reserved = current cap only once pending is cleared
            reservedMicroUsd: effectiveCap,
          })
          .where(eq(memberBudgets.id, existing.id))
          .returning();
      } else if (existing.period === 'total' && isProductBudgetPeriod(params.period)) {
        // Legacy total → product period: apply immediately (renewal never selects total).
        const previousPending = Number(existing.pendingPeriodAmountMicroUsd ?? 0);
        if (previousPending > 0) {
          await applyWalletCredit(previousPending);
        }

        const oldCap = Number(existing.periodAmountMicroUsd ?? 0);
        const consumed =
          Math.max(0, Number(existing.settledUsageMicroUsd ?? 0)) +
          Math.max(0, Number(existing.heldMicroUsd ?? 0));
        const effectiveCap = Math.max(
          params.periodAmountMicroUsd + (existing.temporaryMicroUsd ?? 0),
          consumed,
        );
        const delta = effectiveCap - oldCap;

        if (delta > 0) {
          await applyWalletDebit(delta);
        } else if (delta < 0) {
          await applyWalletCredit(-delta);
        }

        [budget] = await tx
          .update(memberBudgets)
          .set({
            currentPeriodEnd: window.end,
            currentPeriodStart: window.start,
            isActive: true,
            nextRenewalAt: window.nextRenewalAt,
            openrouterLimitReset,
            pendingPeriod: null,
            pendingPeriodAmountMicroUsd: null,
            period: params.period,
            periodAmountMicroUsd: effectiveCap,
            // Same QA M04 carry-over guard as the same-period branch above.
            renewalAmountMicroUsd:
              params.periodAmountMicroUsd < effectiveCap ? params.periodAmountMicroUsd : null,
            renewalStatus: 'active',
            reservedMicroUsd: effectiveCap,
          })
          .where(eq(memberBudgets.id, existing.id))
          .returning();
      } else {
        // Different product period: queue pending (prepaid once). Active cycle unchanged.
        const previousPending = Number(existing.pendingPeriodAmountMicroUsd ?? 0);
        if (previousPending > 0) {
          await applyWalletCredit(previousPending);
        }
        await applyWalletDebit(params.periodAmountMicroUsd);

        const currentCap = Number(existing.periodAmountMicroUsd ?? 0);
        [budget] = await tx
          .update(memberBudgets)
          .set({
            isActive: true,
            pendingPeriod: params.period,
            pendingPeriodAmountMicroUsd: params.periodAmountMicroUsd,
            renewalAmountMicroUsd: null,
            // reserved = current cycle + pending next-period hold (FIN-001: OR uses periodAmount only)
            reservedMicroUsd: currentCap + params.periodAmountMicroUsd,
            renewalStatus: 'active',
          })
          .where(eq(memberBudgets.id, existing.id))
          .returning();
      }

      if (!Number.isSafeInteger(budget.reservedMicroUsd)) throw new Error('AMOUNT_TOO_LARGE');
      const replaced = !params.increase && budget.period === params.period;
      [budget] = await tx
        .update(memberBudgets)
        .set({
          grantRevision: sql`${memberBudgets.grantRevision}+1`,
          ...(replaced
            ? {
                baseAmountMicroUsd: params.periodAmountMicroUsd,
                temporaryMicroUsd:
                  existing?.renewalStatus === 'settled' ? 0 : (existing?.temporaryMicroUsd ?? 0),
              }
            : {}),
        })
        .where(eq(memberBudgets.id, budget.id))
        .returning();
      await checkCapacity(tx, params.orgId);
      if (!params.increase) await cancelRequests(tx, params.orgId, [params.orgMemberId]);
      if (params.sourceId) {
        const [link] = await tx
          .select()
          .from(organizationTeamMembers)
          .where(eq(organizationTeamMembers.orgMemberId, params.orgMemberId));
        if (!link) throw new Error('TEAM_NOT_FOUND');
        await tx.insert(orgGrantEvents).values({
          orgId: params.orgId,
          orgMemberId: params.orgMemberId,
          generation: member.generation,
          budgetId: budget.id,
          epoch: budget.ledgerEpoch,
          teamId: link.teamId,
          sourceId: params.sourceId,
          kind: params.increase ?? 'allocate',
          amount: params.periodAmountMicroUsd,
        });
        await tx.insert(aicoKeyOutbox).values({
          action: 'sync_member_key',
          orgId: params.orgId,
          orgMemberId: params.orgMemberId,
          nextAttemptAt: new Date(),
          payload: {
            generation: member.generation,
            budgetId: budget.id,
            epoch: budget.ledgerEpoch,
            revision: budget.grantRevision,
            issuer: budget.managedKeyProviderId,
          },
        });
      }
      const [freshOrg] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, params.orgId))
        .limit(1);
      if (!freshOrg) throw new Error('ORG_NOT_FOUND');

      const balanceAfterMicroUsd = Number(freshOrg.walletBalanceMicroUsd ?? 0);
      const netDebit = walletDebitMicroUsd - walletCreditMicroUsd;
      const balanceBeforeMicroUsd = balanceAfterMicroUsd + netDebit;
      const ledgerAmount = Math.abs(netDebit);

      // Idempotent re-set of the same cap with no pending clear — no ledger row.
      if (ledgerAmount === 0) {
        return { budget, organization: freshOrg, transaction: null };
      }

      const [txRow] = await tx
        .insert(walletTransactions)
        .values({
          amountMicroUsd: ledgerAmount,
          amountToman: 0,
          balanceAfterMicroUsd,
          balanceBeforeMicroUsd,
          createdByUserId: params.createdByUserId,
          description:
            netDebit < 0
              ? `Reduce period budget for member ${params.orgMemberId}`
              : `Set period budget for member ${params.orgMemberId}`,
          gatewayRefId: params.idempotencyKey ?? null,
          // QA M05/M06: the receipt must say what was asked for vs what was
          // actually applied (floored cap / queued pending), not just the
          // net wallet delta.
          metadata: {
            effectivePeriodAmountMicroUsd: budget.periodAmountMicroUsd,
            pendingPeriod: budget.pendingPeriod ?? null,
            pendingPeriodAmountMicroUsd: budget.pendingPeriodAmountMicroUsd ?? null,
            increase: params.increase,
            requestedPeriod: params.period,
            requestedPeriodAmountMicroUsd: params.periodAmountMicroUsd,
          },
          orgId: params.orgId,
          orgMemberId: params.orgMemberId,
          type: 'allocate',
          userId: member.userId,
        })
        .returning();

      return { budget, organization: freshOrg, transaction: txRow };
    });

  if (!params.idempotencyKey) return apply();
  try {
    return await apply();
  } catch (error) {
    // A concurrent request with the same key committed first (its insert met
    // the unique `gateway_ref_id`, which also rolled this transaction back).
    // The caller asked for exactly that allocation: hand back the winner's,
    // rather than an error the client would retry into confusion (D2).
    if (!isUniqueConstraintViolation(error)) throw error;
    const winner = await replay();
    if (!winner) throw error;
    return winner;
  }
};
