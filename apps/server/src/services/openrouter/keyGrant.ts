import { and, eq } from 'drizzle-orm';

import {
  aicoKeyOutbox,
  type MemberBudgetItem,
  memberBudgets as budgets,
  organizationMembers as members,
  organizations,
  users,
} from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

export type KeyGrant = Pick<
  MemberBudgetItem,
  'id' | 'orgId' | 'ledgerEpoch' | 'grantRevision' | 'openrouterKeyId'
>;

export interface ReclaimEstimate {
  capMicroUsd: number;
  error: string;
  lastSyncedAt: string | null;
  pendingMicroUsd: number;
  refundedMicroUsd: number;
  settledUsageMicroUsd: number;
}

// Network calls cannot participate in the wallet transaction. If a later
// allocation reused the same credential, repair its state after our last
// provider write. A stale job must never resubmit the old grant or amount.
export async function reconcileKeyEffect(
  db: LobeChatDatabase,
  original: MemberBudgetItem,
  freezeIfRevoked?: (
    hash: string,
    provider: string | null,
    secret: string | null,
  ) => Promise<unknown>,
) {
  const { orgId, orgMemberId, openrouterKeyId } = original;
  if (!openrouterKeyId) return;
  const [row] = await db
    .select({
      id: budgets.id,
      epoch: budgets.ledgerEpoch,
      revision: budgets.grantRevision,
      active: budgets.isActive,
      status: budgets.renewalStatus,
      key: budgets.openrouterKeyId,
      issuer: budgets.managedKeyProviderId,
      generation: members.membershipGeneration,
      member: members.status,
      org: organizations.status,
      banned: users.banned,
    })
    .from(budgets)
    .innerJoin(members, and(eq(members.id, budgets.orgMemberId), eq(members.orgId, budgets.orgId)))
    .innerJoin(organizations, eq(organizations.id, members.orgId))
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(budgets.orgId, orgId), eq(budgets.orgMemberId, orgMemberId)));
  if (
    !row ||
    row.member !== 'active' ||
    row.org !== 'active' ||
    row.banned ||
    !row.active ||
    row.status !== 'active'
  ) {
    if (freezeIfRevoked) {
      try {
        await freezeIfRevoked(
          openrouterKeyId,
          original.managedKeyProviderId,
          original.openrouterKeyCiphertext,
        );
      } finally {
        // A suspended organization can reactivate during this last freeze.
        // No freeze callback on the second read, so it only queues a repair.
        await reconcileKeyEffect(db, { ...original, isActive: false });
      }
    }
    return;
  }
  if (row.key !== openrouterKeyId || row.issuer !== original.managedKeyProviderId) return;
  if (
    row.id === original.id &&
    row.epoch === original.ledgerEpoch &&
    row.revision === original.grantRevision &&
    original.isActive &&
    original.renewalStatus === 'active'
  )
    return;
  await db.insert(aicoKeyOutbox).values({
    orgId,
    orgMemberId,
    action: 'sync_member_key',
    nextAttemptAt: new Date(),
    payload: {
      budgetId: row.id,
      epoch: row.epoch,
      revision: row.revision,
      generation: row.generation,
      issuer: row.issuer,
      reason: 'STALE_PROVIDER_EFFECT',
    },
  });
}

/** What ensuring a subject's key did. `unverified`: see {@link ReissueOutcome.unverified}. */
export interface EnsuredKey {
  created: boolean;
  keyId: string | null;
  unverified?: true;
}

/** What an admin key operation did to one subject — ids only, never secrets. */
export interface ReissueOutcome {
  keyId: string | null;
  status:
    | 'ambiguous'
    | 'kept'
    | 'migrated'
    | 'no_key'
    | 'reissued'
    | 'resized'
    | 'shared'
    | 'unsupported';
  /**
   * The key could not be read or its edit's outcome is unknown, so the limit
   * upstream is not known to match the wallet. The caller queues a retry.
   */
  unverified?: boolean;
}
