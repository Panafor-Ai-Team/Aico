import { TRPCError } from '@trpc/server';
import { and, eq, sql } from 'drizzle-orm';

import {
  OrganizationModel,
  reclaimSnapshotOf,
  reclaimSnapshotsEqual,
} from '@/database/models/organization';
import { grantIdentity } from '@/database/models/organization/governance';
import { lockAdministration, lockOrganization } from '@/database/models/organization/teamLifecycle';
import { aicoKeyOutbox, memberBudgets, walletTransactions } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';
import { hasRetiredCycleFunds } from '@/database/utils/aicoMoney';
import { isLedgerAuthoritative } from '@/server/services/aico/ledger/state';
import { AicoOpenRouterKeyService } from '@/server/services/openrouter/keyService';

import { requireOrgManager } from './procedure';

export async function revokeBudget(
  db: LobeChatDatabase,
  actor: string,
  input: { orgId: string; orgMemberId: string; grant?: string | null },
  context: { ipAddress?: string | null; userAgent?: string | null },
) {
  const { orgId, orgMemberId, grant } = input;
  if (!grant) throw new TRPCError({ code: 'CONFLICT', message: 'REFRESH_GRANT_REQUIRED' });
  const readReceipt = async (reader: LobeChatDatabase) => {
    const [receipt] = await reader
      .select({
        balance: walletTransactions.balanceAfterMicroUsd,
        credited: walletTransactions.amountMicroUsd,
      })
      .from(walletTransactions)
      .where(
        and(
          eq(walletTransactions.orgId, orgId),
          eq(walletTransactions.orgMemberId, orgMemberId),
          eq(walletTransactions.type, 'reclaim'),
          eq(walletTransactions.createdByUserId, actor),
          sql`${walletTransactions.metadata}->>'revokeGrant'=${grant}`,
        ),
      )
      .limit(1);

    return receipt && { balance: receipt.balance ?? 0, credited: receipt.credited ?? 0 };
  };
  // Recheck authority under the same locks as a grant change. Never hold
  // a database lock while waiting for the provider.
  const prepared = await db.transaction(async (tx) => {
    await lockAdministration(tx, orgId);
    const [prior] = await tx
      .select({
        settledUsageMicroUsd: memberBudgets.settledUsageMicroUsd,
        renewalAmountMicroUsd: memberBudgets.renewalAmountMicroUsd,
        id: memberBudgets.id,
        grantRevision: memberBudgets.grantRevision,
        managedKeyProviderId: memberBudgets.managedKeyProviderId,
        ledgerEpoch: memberBudgets.ledgerEpoch,
        openrouterKeyId: memberBudgets.openrouterKeyId,
        pendingPeriodAmountMicroUsd: memberBudgets.pendingPeriodAmountMicroUsd,
        periodAmountMicroUsd: memberBudgets.periodAmountMicroUsd,
        renewalStatus: memberBudgets.renewalStatus,
      })
      .from(memberBudgets)
      .where(and(eq(memberBudgets.orgId, orgId), eq(memberBudgets.orgMemberId, orgMemberId)))
      .for('update');
    await lockOrganization(tx, orgId);
    const model = new OrganizationModel(tx);
    await requireOrgManager(model, actor, orgId);
    const member = await model.getMemberInOrg(input);
    if (
      !member ||
      member.status !== 'active' ||
      !prior ||
      grant !== grantIdentity(prior, member.membershipGeneration) ||
      prior.renewalStatus === 'settled'
    ) {
      // The target can leave after the wallet commit but before the caller
      // receives it. Only the original, still-authorized manager may replay.
      const receipt = await readReceipt(tx);
      if (receipt) return { receipt };
      if (!member || member.status !== 'active')
        throw new TRPCError({ code: 'NOT_FOUND', message: 'MEMBER_NOT_FOUND' });
      throw new TRPCError({ code: 'CONFLICT', message: 'REFRESH_GRANT_REQUIRED' });
    }
    if (prior.renewalStatus === 'reclaim_pending' || prior.renewalStatus === 'renewal_pending')
      throw new TRPCError({ code: 'CONFLICT', message: 'BUDGET_CHANGE_PENDING' });
    if (
      !prior.openrouterKeyId &&
      !hasRetiredCycleFunds(prior) &&
      !(await isLedgerAuthoritative(tx))
    )
      throw new TRPCError({ code: 'NOT_FOUND', message: 'No managed key to reclaim' });
    // Fence holds, key synchronization, grant changes and scheduled renewals
    // before handing control to the gateway. Keep all counters until close.
    const [fenced] = await tx
      .update(memberBudgets)
      .set({
        isActive: false,
        renewalStatus: 'reclaim_pending',
        grantRevision: prior.grantRevision + 1,
      })
      .where(and(eq(memberBudgets.id, prior.id), eq(memberBudgets.orgId, orgId)))
      .returning({ grantRevision: memberBudgets.grantRevision });
    const expected = reclaimSnapshotOf({ ...prior, ...fenced });
    const [job] = await tx
      .insert(aicoKeyOutbox)
      .values({
        action: 'reclaim_member',
        orgId,
        orgMemberId,
        userId: member.userId,
        openrouterKeyId: prior.openrouterKeyId,
        payload: { expected, grant, reason: 'direct_revoke', createdByUserId: actor },
        status: 'pending',
        nextAttemptAt: new Date(Date.now() + 5 * 60_000),
      })
      .returning({ id: aicoKeyOutbox.id });
    return { expected, jobId: job.id };
  });
  if (prepared.receipt) return prepared.receipt;
  const { expected, jobId } = prepared;
  const reclaimed = await new AicoOpenRouterKeyService(db).reclaimMemberKey({ ...input, expected });
  if (!reclaimed) throw new TRPCError({ code: 'NOT_FOUND', message: 'No managed key to reclaim' });
  if (reclaimed.expected && !reclaimSnapshotsEqual(expected, reclaimed.expected))
    throw new Error('BUDGET_CHANGED_DURING_RECLAIM');
  const result = await new OrganizationModel(db).reclaimMemberRemainingCredit({
    orgId,
    orgMemberId,
    createdByUserId: actor,
    expected,
    strictSnapshot: true,
    direct: { ...context, source: 'trpc', grant },
    metadata: reclaimed.estimated ? { estimatedReclaim: reclaimed.estimated } : undefined,
    remainingMicroUsd: reclaimed.remainingMicroUsd,
    useLedgerRemaining: await isLedgerAuthoritative(db),
  });
  // The job may have completed during a slow provider response.
  if (!result.transaction) {
    const receipt = await readReceipt(db);
    if (receipt) return receipt;
    throw new TRPCError({ code: 'CONFLICT', message: 'REFRESH_GRANT_REQUIRED' });
  }
  // Timeout or process death leaves the pinned job retryable. A simultaneous
  // worker owns its own acknowledgement, and the wallet CAS prevents replay.
  if (jobId)
    await db
      .update(aicoKeyOutbox)
      .set({ status: 'succeeded' })
      .where(
        and(
          eq(aicoKeyOutbox.id, jobId),
          eq(aicoKeyOutbox.status, 'pending'),
          eq(aicoKeyOutbox.attempts, 0),
        ),
      );
  return {
    balance: result.organization.walletBalanceMicroUsd ?? 0,
    credited: Number(result.transaction?.amountMicroUsd ?? 0),
  };
}
