import { and, eq, ne, sql } from 'drizzle-orm';

import {
  type MemberBudgetItem,
  memberBudgets,
  organizationMembers,
  organizations,
  walletTransactions,
} from '../../schemas/aicoOrganization';
import { users } from '../../schemas/user';
import type { LobeChatDatabase } from '../../type';
import { currentCycleLimitMicroUsd } from '../../utils/aicoMoney';
import { AicoSecurityAuditLogModel } from '../aicoSecurityAuditLog';
import { closeCycle } from './governance';
import { lockAdministration } from './teamLifecycle';

/** The member budget a reclaim figure was read against (N4). */
export interface ReclaimBudgetSnapshot {
  budgetId?: string;
  grantRevision?: number;
  issuer?: string | null;
  ledgerEpoch: number;
  openrouterKeyId: string | null;
  pendingPeriodAmountMicroUsd: number;
  periodAmountMicroUsd: number;
}

type ReclaimBudgetFields = {
  id?: string;
  grantRevision?: number;
  managedKeyProviderId?: string | null;
  ledgerEpoch?: number | null;
  openrouterKeyId?: string | null;
  pendingPeriodAmountMicroUsd?: number | null;
  periodAmountMicroUsd?: number | null;
};

/** The reclaim-relevant view of a member budget (N4). */
export const reclaimSnapshotOf = (budget: ReclaimBudgetFields): ReclaimBudgetSnapshot => ({
  budgetId: budget.id,
  grantRevision: budget.grantRevision,
  issuer: budget.managedKeyProviderId ?? null,
  ledgerEpoch: Number(budget.ledgerEpoch ?? 0),
  openrouterKeyId: budget.openrouterKeyId ?? null,
  pendingPeriodAmountMicroUsd: Number(budget.pendingPeriodAmountMicroUsd ?? 0),
  periodAmountMicroUsd: Number(budget.periodAmountMicroUsd ?? 0),
});

/** Reads a snapshot back from an outbox payload; anything malformed is `undefined`. */
export const parseReclaimSnapshot = (value: unknown): ReclaimBudgetSnapshot | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (
    typeof v.ledgerEpoch !== 'number' ||
    typeof v.periodAmountMicroUsd !== 'number' ||
    typeof v.pendingPeriodAmountMicroUsd !== 'number' ||
    (v.openrouterKeyId !== null && typeof v.openrouterKeyId !== 'string')
  ) {
    return undefined;
  }
  const identity =
    typeof v.budgetId === 'string' &&
    v.budgetId.length &&
    typeof v.grantRevision === 'number' &&
    Number.isSafeInteger(v.grantRevision) &&
    v.grantRevision >= 0 &&
    (v.issuer === null || typeof v.issuer === 'string')
      ? { budgetId: v.budgetId, grantRevision: v.grantRevision, issuer: v.issuer }
      : undefined;
  if (!identity && ('budgetId' in v || 'grantRevision' in v || 'issuer' in v)) return undefined;
  return {
    ...identity,
    ledgerEpoch: v.ledgerEpoch,
    openrouterKeyId: v.openrouterKeyId,
    pendingPeriodAmountMicroUsd: v.pendingPeriodAmountMicroUsd,
    periodAmountMicroUsd: v.periodAmountMicroUsd,
  };
};

export const reclaimSnapshotsEqual = (a: ReclaimBudgetSnapshot, b: ReclaimBudgetSnapshot) =>
  // Pre-expansion sweeps predate grant revisions. Only untouched rows qualify.
  (a.budgetId === undefined
    ? (b.grantRevision ?? 0) === 0
    : a.budgetId === b.budgetId && a.grantRevision === b.grantRevision && a.issuer === b.issuer) &&
  a.ledgerEpoch === b.ledgerEpoch &&
  a.openrouterKeyId === b.openrouterKeyId &&
  a.periodAmountMicroUsd === b.periodAmountMicroUsd &&
  a.pendingPeriodAmountMicroUsd === b.pendingPeriodAmountMicroUsd;

/**
 * Reclaims a member's remaining reserved credit back to the org wallet on
 * revoke/remove, and clears the OpenRouter key material. In ledger mode calculate spend and
 * outstanding holds under lock. Otherwise use the provider measurement
 * for the pinned grant, including any prepaid next period.
 *
 * Idempotent (FIN-002): a second reclaim on an already-settled budget is a
 * no-op and must not credit the org wallet again. A deleted organization
 * keeps the remainder forfeited — the wallet is not credited.
 *
 * The period cap is zeroed alongside the reservation. Leaving a stale
 * `periodAmountMicroUsd` behind would make a later `allocateMemberCredit` for
 * the same period compute `delta = 0` and re-activate a fully funded budget
 * without ever debiting the org wallet. Usage history
 * (`settledUsageMicroUsd`, multiplier checkpoint) is deliberately preserved.
 */
export const reclaimCredit = async (
  db: LobeChatDatabase,
  params: {
    /** Null when reclaim runs from the background key outbox rather than a manager action. */
    createdByUserId?: string | null;
    /** Overrides the default ledger description — the bulk sweep stamps its batch id here. */
    description?: string;
    /**
     * N4: the budget `remainingMicroUsd` was read against. When given, a budget
     * that has changed since (new cycle, new cap, new key) is not settled: the
     * figure belongs to a state that no longer exists, and settling would
     * refund a cycle twice or drop an allocation. The caller retries.
     */
    expected?: ReclaimBudgetSnapshot;
    removal?: { generation: number; budgetId: string; revision: number };
    strictSnapshot?: boolean;
    direct?: {
      grant: string;
      source: 'job' | 'trpc';
      ipAddress?: string | null;
      userAgent?: string | null;
    };
    /**
     * Stamped on the ledger row. The key service sets it when the refund was
     * estimated from the last synced usage because the key could not be read.
     */
    metadata?: Record<string, unknown>;
    orgId: string;
    orgMemberId: string;
    remainingMicroUsd: number;
    /**
     * Recompute the refund from ledger columns under the budget row lock
     * (cycle − settled − held + pending), ignoring `remainingMicroUsd`. Nothing
     * can place a hold between the read and the refund.
     */
    useLedgerRemaining?: boolean;
  },
) => {
  let remaining =
    Number.isInteger(params.remainingMicroUsd) && params.remainingMicroUsd > 0
      ? params.remainingMicroUsd
      : 0;

  return db.transaction(async (tx) => {
    await lockAdministration(tx, params.orgId);
    const member = await tx.query.organizationMembers.findFirst({
      where: and(
        eq(organizationMembers.id, params.orgMemberId),
        eq(organizationMembers.orgId, params.orgId),
      ),
    });
    if (!member) throw new Error('MEMBER_NOT_FOUND');

    const [existingBudget] = await tx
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

    // What this close counts as used only because a hold is still open. It is
    // parked in the budget's pool: if the hold settles for less, the
    // difference goes back to the org from there.
    let withheldForOpenHolds = 0;
    if (params.useLedgerRemaining && existingBudget) {
      const cycle = currentCycleLimitMicroUsd(existingBudget);
      const settledUsage = Math.max(0, Number(existingBudget.settledUsageMicroUsd ?? 0));
      const held = Math.max(0, Number(existingBudget.heldMicroUsd ?? 0));
      remaining =
        Math.max(0, cycle - settledUsage - held) +
        Math.max(0, Number(existingBudget.pendingPeriodAmountMicroUsd ?? 0));
      withheldForOpenHolds = Math.min(held, Math.max(0, cycle - settledUsage));
    }

    // Only the recorded direct operation can consume this grant. A
    // concurrent removal will finalize from its cycle receipt on retry.
    if (existingBudget?.renewalStatus === 'reclaim_pending' && !params.direct)
      throw new Error('RECLAIM_PENDING');
    const { expected, removal } = params;
    if (
      removal &&
      (member.membershipGeneration !== removal.generation ||
        member.status !== 'revocation_pending' ||
        existingBudget?.id !== removal.budgetId ||
        existingBudget.grantRevision !== removal.revision)
    )
      throw new Error('BUDGET_CHANGED_DURING_RECLAIM');
    if (
      expected &&
      (!params.useLedgerRemaining || params.strictSnapshot || removal) &&
      (!existingBudget ||
        (existingBudget.renewalStatus !== 'settled' &&
          !reclaimSnapshotsEqual(expected, reclaimSnapshotOf(existingBudget))))
    ) {
      throw new Error('BUDGET_CHANGED_DURING_RECLAIM');
    }

    let budget: MemberBudgetItem | null = existingBudget ?? null;
    if (existingBudget) {
      const [casBudget] = await tx
        .update(memberBudgets)
        .set({
          isActive: false,
          openrouterKeyCiphertext: null,
          openrouterKeyId: null,
          pendingPeriod: null,
          pendingPeriodAmountMicroUsd: null,
          // Zeroed so a later re-allocation debits the wallet in full (see above).
          periodAmountMicroUsd: 0,
          renewalAmountMicroUsd: null,
          renewalStatus: 'settled',
          reservedMicroUsd: 0,
          // A ledger close ends the cycle its open holds belong to: they move
          // out of the cycle's counters (into the pool) and the epoch moves on,
          // so their settle is recognised as late (see `settleLate`).
          ...(params.useLedgerRemaining
            ? {
                closedHoldPoolMicroUsd: sql`${memberBudgets.closedHoldPoolMicroUsd} + ${withheldForOpenHolds}`,
                heldMicroUsd: 0,
                ledgerEpoch: sql`${memberBudgets.ledgerEpoch} + 1`,
                openHolds: 0,
              }
            : {}),
        })
        .where(
          and(eq(memberBudgets.id, existingBudget.id), ne(memberBudgets.renewalStatus, 'settled')),
        )
        .returning();

      if (!casBudget) {
        // Already settled — return current org balance without inventing money.
        const organization = await tx.query.organizations.findFirst({
          where: eq(organizations.id, params.orgId),
        });
        if (!organization) throw new Error('ORG_NOT_FOUND');
        return { budget: existingBudget, organization, transaction: null };
      }
      await closeCycle(tx, existingBudget, 'reclaim', remaining, withheldForOpenHolds);
      budget = casBudget;
    }

    // D1: locked after the budget (the order renewal and allocate use), so a
    // delete committing now is seen below instead of credited over.
    const [orgBefore] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, params.orgId))
      .limit(1)
      .for('update');
    if (!orgBefore) throw new Error('ORG_NOT_FOUND');

    const balanceBeforeMicroUsd = Number(orgBefore.walletBalanceMicroUsd ?? 0);
    const balanceBeforeToman = Number(orgBefore.walletBalanceToman ?? 0);

    // A queued operation can outlive its author. Match the wallet FK's
    // ON DELETE SET NULL behavior and hold the row through both inserts.
    const [author] = params.createdByUserId
      ? await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, params.createdByUserId))
          .for('key share')
      : [];
    const createdByUserId = author?.id ?? null;
    if (params.direct) {
      await new AicoSecurityAuditLogModel(tx).create({
        action: 'org.key.reclaim_member',
        actorUserId: createdByUserId,
        organizationId: params.orgId,
        source: params.direct.source,
        ipAddress: params.direct.ipAddress,
        userAgent: params.direct.userAgent,
        targetId: params.orgMemberId,
        targetType: 'organization_member',
        metadata: {
          estimatedReclaim: params.metadata?.estimatedReclaim ?? null,
          remainingMicroUsd: orgBefore.status === 'deleted' ? 0 : remaining,
        },
      });
    }

    // Deletion already forfeited the wallet. Returning this member's remainder
    // would recreate a balance on a tombstone the owner was told is gone.
    if (orgBefore.status === 'deleted') {
      let transaction = null;
      if (remaining > 0) {
        const [row] = await tx
          .insert(walletTransactions)
          .values({
            amountMicroUsd: 0,
            amountToman: 0,
            balanceAfterMicroUsd: balanceBeforeMicroUsd,
            balanceAfterToman: balanceBeforeToman,
            balanceBeforeMicroUsd,
            balanceBeforeToman,
            createdByUserId,
            description:
              params.description ??
              'Forfeited remaining member credit because the organization was deleted',
            metadata: { ...params.metadata, forfeitedMicroUsd: remaining, reason: 'org_deleted' },
            orgId: params.orgId,
            orgMemberId: params.orgMemberId,
            type: 'adjustment',
            userId: member.userId,
          })
          .returning();
        transaction = row;
      }
      return { budget, organization: orgBefore, transaction };
    }

    const [organization] = await tx
      .update(organizations)
      .set({
        walletBalanceMicroUsd: sql`${organizations.walletBalanceMicroUsd} + ${remaining}`,
      })
      .where(eq(organizations.id, params.orgId))
      .returning();
    if (!organization) throw new Error('ORG_NOT_FOUND');

    const [transaction] = await tx
      .insert(walletTransactions)
      .values({
        amountMicroUsd: remaining,
        amountToman: 0,
        balanceAfterMicroUsd: Number(organization.walletBalanceMicroUsd ?? 0),
        balanceBeforeMicroUsd,
        createdByUserId,
        description:
          params.description ?? `Reclaim remaining credit from member ${params.orgMemberId}`,
        metadata: params.direct
          ? { ...params.metadata, revokeGrant: params.direct.grant }
          : params.metadata,
        orgId: params.orgId,
        orgMemberId: params.orgMemberId,
        type: 'reclaim',
        userId: member.userId,
      })
      .returning();

    return { budget, organization, transaction };
  });
};
