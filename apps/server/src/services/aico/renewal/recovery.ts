import { and, eq, inArray } from 'drizzle-orm';

import {
  type OrganizationModel,
  parseReclaimSnapshot,
  reclaimSnapshotOf,
  reclaimSnapshotsEqual,
} from '@/database/models/organization';
import { lockAdministration } from '@/database/models/organization/teamLifecycle';
import {
  aicoKeyOutbox,
  type AicoKeyOutboxItem,
  memberBudgetCycles,
  memberBudgets,
  organizationMembers,
} from '@/database/schemas';
import type { LobeChatDatabase, Transaction } from '@/database/type';
import { hasValidManagedKeyId, nextCycleAmount } from '@/database/utils/aicoMoney';
import { reconcileKeyEffect } from '@/server/services/openrouter/keyGrant';
import type { AicoOpenRouterKeyService } from '@/server/services/openrouter/keyService';

import { isLedgerAuthoritative } from '../ledger/state';

export async function currentSync(model: OrganizationModel, row: AicoKeyOutboxItem) {
  const { orgId, orgMemberId, payload } = row;
  if (payload?.generation === undefined) return true;
  if (!orgId || !orgMemberId) return false;
  const member = await model.getMemberInOrg({ orgId, orgMemberId });
  if (member?.status !== 'active' || member.membershipGeneration !== payload.generation)
    return false;
  const grant = await model.getMemberBudgetForOrg({ orgId, orgMemberId });
  return (
    grant?.id === payload.budgetId &&
    !!grant?.isActive &&
    (grant.renewalStatus === 'active' ||
      (!!payload.batchKey && grant.renewalStatus === 'renewal_failed')) &&
    grant.ledgerEpoch === payload.epoch &&
    grant.grantRevision === payload.revision &&
    (!payload.issuer || payload.issuer === grant.managedKeyProviderId)
  );
}

export async function reclaimOutbox({
  db,
  keyService,
  orgModel,
  row,
}: {
  db: LobeChatDatabase;
  keyService: AicoOpenRouterKeyService;
  orgModel: OrganizationModel;
  row: AicoKeyOutboxItem;
}) {
  const { orgId, orgMemberId, payload } = row;
  if (!orgId || !orgMemberId) throw new Error('ORG_MEMBER_ID_REQUIRED');
  const expected = parseReclaimSnapshot(payload?.expected);
  const direct = payload?.reason === 'direct_revoke';
  const grant = typeof payload?.grant === 'string' ? payload.grant : undefined;
  if (direct && (!grant || !expected?.budgetId)) throw new Error('INVALID_RECLAIM_JOB');
  if ((direct || payload?.expected !== undefined) && !expected)
    throw new Error('INVALID_RECLAIM_JOB');
  const { generation, budgetId, revision } = payload ?? {};
  const removal =
    typeof generation === 'number' && typeof budgetId === 'string' && typeof revision === 'number'
      ? { generation, budgetId, revision }
      : undefined;
  if (generation !== undefined && (!removal || !expected)) throw new Error('INVALID_REMOVAL_JOB');
  if (removal) {
    const member = await orgModel.getMemberInOrg({ orgId, orgMemberId });
    if (
      member?.status !== 'revocation_pending' ||
      member.membershipGeneration !== removal.generation
    )
      return;
  }
  // Historical jobs without a sweep snapshot may complete only a pending
  // removal or deletion. A rejoined member's current grant is unrelated.
  let legacyGeneration: number | undefined;
  if (!expected) {
    if (payload?.reason === 'org_deleted') {
      if ((await orgModel.getById(orgId))?.status !== 'deleted') return;
    } else {
      const member = await orgModel.getMemberInOrg({ orgId, orgMemberId });
      if (member?.status !== 'revocation_pending') return;
      legacyGeneration = member.membershipGeneration;
    }
  }
  if (expected) {
    const current = await orgModel.getMemberBudgetForOrg({ orgId, orgMemberId });
    if (removal && current?.id === removal.budgetId && current.renewalStatus === 'settled') {
      // The prior worker may have committed the refund and died before finalization.
      const [receipt] = await db
        .select({ id: memberBudgetCycles.id })
        .from(memberBudgetCycles)
        .where(
          and(
            eq(memberBudgetCycles.orgId, orgId),
            eq(memberBudgetCycles.orgMemberId, orgMemberId),
            eq(memberBudgetCycles.generation, removal.generation),
            eq(memberBudgetCycles.budgetId, removal.budgetId),
            eq(memberBudgetCycles.epoch, expected.ledgerEpoch),
            eq(memberBudgetCycles.revision, removal.revision),
            eq(memberBudgetCycles.closeReason, 'reclaim'),
          ),
        );
      if (!receipt) throw new Error('RECLAIM_RECEIPT_MISSING');
      await orgModel.finalizeMemberRevocation(orgMemberId, removal.generation);
      return;
    }
    if (!removal && current?.renewalStatus === 'settled') return;
    if (!direct && current?.renewalStatus === 'reclaim_pending') {
      if (removal) throw new Error('RECLAIM_PENDING');
      return;
    }
    if (
      !current ||
      !reclaimSnapshotsEqual(expected, reclaimSnapshotOf(current)) ||
      (removal && (current.id !== removal.budgetId || current.grantRevision !== removal.revision))
    ) {
      if (removal || payload?.reason === 'org_deleted') throw new Error('RECLAIM_MANUAL_REVIEW');
      // A worker may have frozen this credential and died before recording
      // compensation. Re-check the current grant before acknowledging a stale
      // sweep. Never reissue the old refund or restore its old limit.
      if (
        current &&
        expected.openrouterKeyId &&
        current.openrouterKeyId === expected.openrouterKeyId &&
        (expected.issuer === undefined || expected.issuer === current.managedKeyProviderId)
      ) {
        await reconcileKeyEffect(db, {
          ...current,
          id: expected.budgetId ?? current.id,
          grantRevision: expected.grantRevision ?? 0,
          ledgerEpoch: expected.ledgerEpoch,
        });
      }
      return;
    }
  }
  const current = !expected
    ? await orgModel.getMemberBudgetForOrg({ orgId, orgMemberId })
    : undefined;
  if (!direct && current?.renewalStatus === 'reclaim_pending') throw new Error('RECLAIM_PENDING');
  const pinned =
    expected ??
    (current && current.renewalStatus !== 'settled' ? reclaimSnapshotOf(current) : undefined);
  if (!pinned) {
    if (legacyGeneration !== undefined)
      await orgModel.finalizeMemberRevocation(orgMemberId, legacyGeneration);
    return;
  }
  if (legacyGeneration !== undefined) {
    const member = await orgModel.getMemberInOrg({ orgId, orgMemberId });
    if (member?.status !== 'revocation_pending' || member.membershipGeneration !== legacyGeneration)
      return;
  }
  const sweep = typeof payload?.batchId === 'string' && !!expected;
  const keylessSweep = sweep && !hasValidManagedKeyId(pinned.openrouterKeyId);
  const reclaimed = keylessSweep
    ? null
    : await keyService.reclaimMemberKey({ expected: pinned, orgId, orgMemberId });
  const authoritative = await isLedgerAuthoritative(db);
  if (!reclaimed && (direct || ((removal || sweep) && !keylessSweep && !authoritative)))
    throw new Error('RECLAIM_MANUAL_REVIEW');
  await orgModel.reclaimMemberRemainingCredit({
    createdByUserId: typeof payload?.createdByUserId === 'string' ? payload.createdByUserId : null,
    expected: pinned,
    direct: direct && grant ? { grant, source: 'job' } : undefined,
    strictSnapshot: true,
    removal,
    metadata: reclaimed?.estimated ? { estimatedReclaim: reclaimed.estimated } : undefined,
    orgId,
    orgMemberId,
    remainingMicroUsd: reclaimed?.remainingMicroUsd ?? 0,
    useLedgerRemaining: authoritative || keylessSweep,
  });
  if (removal) await orgModel.finalizeMemberRevocation(orgMemberId, removal.generation);
  else if (legacyGeneration !== undefined)
    await orgModel.finalizeMemberRevocation(orgMemberId, legacyGeneration);
}

export async function freezeDueBudgets(
  db: LobeChatDatabase,
  orgId: string,
  batch: {
    budgetId: string;
    memberId: string;
    generation: number;
    budgetEpoch: number;
    revision: number;
    nextRenewalAt: Date;
  }[],
) {
  return db.transaction(async (tx) => {
    await lockAdministration(tx, orgId);
    const ids = batch.map((b) => b.budgetId);
    const grants = await tx
      .select()
      .from(memberBudgets)
      .where(and(eq(memberBudgets.orgId, orgId), inArray(memberBudgets.id, ids)))
      .orderBy(memberBudgets.id)
      .for('update');
    const members = await tx
      .select()
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.orgId, orgId),
          inArray(
            organizationMembers.id,
            batch.map((b) => b.memberId),
          ),
          eq(organizationMembers.status, 'active'),
        ),
      )
      .orderBy(organizationMembers.id)
      .for('update');
    const active = new Map(members.map((m) => [m.id, m.membershipGeneration]));
    const byId = new Map(grants.map((g) => [g.id, g]));
    for (const b of batch) {
      const row = byId.get(b.budgetId);
      if (
        !row ||
        row.orgMemberId !== b.memberId ||
        row.ledgerEpoch !== b.budgetEpoch ||
        row.grantRevision !== b.revision ||
        active.get(b.memberId) !== b.generation ||
        row.nextRenewalAt?.getTime() !== b.nextRenewalAt.getTime() ||
        row.renewalStatus === 'settled' ||
        (!row.isActive && row.renewalStatus !== 'renewal_failed')
      )
        return false;
    }
    await tx
      .update(memberBudgets)
      .set({ isActive: true, renewalStatus: 'renewal_pending' })
      .where(and(eq(memberBudgets.orgId, orgId), inArray(memberBudgets.id, ids)));
    return true;
  });
}

export async function lockRenewalGrants(
  tx: Transaction,
  orgId: string,
  batch: {
    budgetId: string;
    budgetEpoch: number;
    revision: number;
    currentPeriodAmountMicroUsd: number;
    prepaidMicroUsd: number;
    nextPeriodAmountMicroUsd: number;
    nextPeriod: string;
  }[],
) {
  const read = new Map(batch.map((b) => [b.budgetId, b]));
  const locked = await tx
    .select()
    .from(memberBudgets)
    .where(and(eq(memberBudgets.orgId, orgId), inArray(memberBudgets.id, [...read.keys()])))
    .orderBy(memberBudgets.id)
    .for('update');
  const valid = locked.every((row) => {
    const b = read.get(row.id);
    return (
      b &&
      row.ledgerEpoch === b.budgetEpoch &&
      row.grantRevision === b.revision &&
      row.renewalStatus === 'renewal_pending' &&
      row.periodAmountMicroUsd === b.currentPeriodAmountMicroUsd &&
      (row.pendingPeriodAmountMicroUsd ?? 0) === b.prepaidMicroUsd &&
      nextCycleAmount(row) === b.nextPeriodAmountMicroUsd &&
      (row.pendingPeriod ?? row.period) === b.nextPeriod
    );
  });
  if (!valid || locked.length !== batch.length) throw new Error('BUDGETS_CHANGED_DURING_RENEWAL');
  return new Map(locked.map((row) => [row.id, row]));
}

type SyncGrant = {
  epoch: number;
  generation: number;
  id: string;
  orgId: string;
  revision: number;
};

export async function syncVerifiedKey(
  keyService: AicoOpenRouterKeyService,
  orgMemberId: string,
  grant?: SyncGrant,
) {
  const result = grant
    ? await keyService.ensureMemberKey(orgMemberId, grant)
    : await keyService.ensureMemberKey(orgMemberId);
  if (result?.unverified) throw new Error('KEY_SYNC_UNVERIFIED');
}

function activeGrant(db: LobeChatDatabase, orgMemberId: string, grant: SyncGrant) {
  return and(
    eq(memberBudgets.id, grant.id),
    eq(memberBudgets.orgId, grant.orgId),
    eq(memberBudgets.orgMemberId, orgMemberId),
    eq(memberBudgets.ledgerEpoch, grant.epoch),
    eq(memberBudgets.grantRevision, grant.revision),
    eq(memberBudgets.isActive, true),
    inArray(
      memberBudgets.orgMemberId,
      db
        .select({ id: organizationMembers.id })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.id, orgMemberId),
            eq(organizationMembers.orgId, grant.orgId),
            eq(organizationMembers.membershipGeneration, grant.generation),
            eq(organizationMembers.status, 'active'),
          ),
        ),
    ),
  );
}

export async function retryFailedGrant(
  db: LobeChatDatabase,
  keyService: AicoOpenRouterKeyService,
  orgMemberId: string,
  grant: SyncGrant,
) {
  // The same budget row survives reallocation and rejoin. Fence both the
  // reopen and failure writes around the asynchronous provider operation.
  const target = activeGrant(db, orgMemberId, grant);
  const [reopened] = await db
    .update(memberBudgets)
    .set({ renewalStatus: 'active' })
    .where(and(target, eq(memberBudgets.renewalStatus, 'renewal_failed')))
    .returning({ id: memberBudgets.id });
  if (!reopened) return false;
  try {
    await syncVerifiedKey(keyService, orgMemberId, grant);
    return true;
  } catch (error) {
    await db
      .update(memberBudgets)
      .set({ renewalStatus: 'renewal_failed' })
      .where(and(target, eq(memberBudgets.renewalStatus, 'active')));
    throw error;
  }
}

export async function syncOutbox({
  db,
  keyService,
  orgModel,
  row,
}: {
  db: LobeChatDatabase;
  keyService: AicoOpenRouterKeyService;
  orgModel: OrganizationModel;
  row: AicoKeyOutboxItem;
}) {
  const { orgId, orgMemberId, payload } = row;
  if (!orgMemberId) throw new Error('ORG_MEMBER_ID_REQUIRED');
  if (!(await currentSync(orgModel, row))) return;
  const grant =
    orgId &&
    typeof payload?.budgetId === 'string' &&
    typeof payload.epoch === 'number' &&
    typeof payload.revision === 'number' &&
    typeof payload.generation === 'number'
      ? {
          orgId,
          id: payload.budgetId,
          epoch: payload.epoch,
          revision: payload.revision,
          generation: payload.generation,
        }
      : undefined;
  if (grant && payload?.batchKey && (await retryFailedGrant(db, keyService, orgMemberId, grant)))
    return;
  await syncVerifiedKey(keyService, orgMemberId, grant);
}

// A failed sync belongs to the just-funded replacement, a failed renewal to
// the old grant. Only a successful transition can enqueue provider effects.
export async function failGrants(
  db: LobeChatDatabase,
  orgId: string,
  budgets: {
    budgetId: string;
    memberId: string;
    generation: number;
    budgetEpoch: number;
    revision: number;
  }[],
  batchKey: string,
  reason: string,
  now: Date,
  alreadyFailed: Set<string>,
  sync = false,
) {
  await db.transaction(async (tx) => {
    await lockAdministration(tx, orgId);
    for (const b of [...budgets].sort((a, c) => a.budgetId.localeCompare(c.budgetId))) {
      const epoch = b.budgetEpoch + Number(sync);
      const revision = b.revision + Number(sync);
      const [failed] = await tx
        .update(memberBudgets)
        .set({ renewalStatus: 'renewal_failed', ...(!sync ? { isActive: false } : {}) })
        .where(
          and(
            activeGrant(tx, b.memberId, {
              orgId,
              id: b.budgetId,
              epoch,
              revision,
              generation: b.generation,
            }),
            eq(memberBudgets.renewalStatus, sync ? 'active' : 'renewal_pending'),
          ),
        )
        .returning({ id: memberBudgets.id });
      if (!failed || alreadyFailed.has(b.budgetId)) continue;
      await tx.insert(aicoKeyOutbox).values({
        action: 'disable_member_key',
        nextAttemptAt: now,
        orgId,
        orgMemberId: b.memberId,
        payload: {
          budgetId: b.budgetId,
          generation: b.generation,
          epoch,
          revision,
          batchKey,
          reason,
        },
      });
    }
  });
}
