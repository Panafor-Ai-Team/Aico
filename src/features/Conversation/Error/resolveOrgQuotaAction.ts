import type { OrgQuotaFailure } from '@lobechat/types';

import { isAicoManagedRuntimeProvider } from '@/features/AicoBilling/isManagedRuntimeProvider';

type FailureBody = { quotaFailure?: unknown; error?: unknown; detail?: unknown };
export function readQuotaFailure(
  body: unknown,
  provider: string | undefined,
): OrgQuotaFailure | undefined {
  if (!isAicoManagedRuntimeProvider(provider) || !body || typeof body !== 'object') return;
  const { quotaFailure, error, detail } = body as FailureBody;
  if (!quotaFailure || typeof quotaFailure !== 'object') return;
  const { code, proof, nonce } = quotaFailure as Partial<OrgQuotaFailure>;
  if (
    (code !== 'MEMBER_BUDGET_NOT_ALLOCATED' && code !== 'MEMBER_BUDGET_UNFUNDED') ||
    code !== (error ?? detail) ||
    typeof proof !== 'string' ||
    proof.length !== 43 ||
    typeof nonce !== 'string' ||
    nonce.length !== 36
  )
    return;
  return { code, proof, nonce };
}

// A batch-level card cannot unambiguously identify a failed operation when
// multiple tasks share the card. Never manufacture a payer from the batch.
export function batchQuotaFailure(
  rows: readonly { task: { error?: { body: unknown } } }[],
  provider: string | undefined,
) {
  return rows.length === 1 ? readQuotaFailure(rows[0].task.error?.body, provider) : undefined;
}

type Verification = {
  amount: number;
  base: number;
  code: string;
  exhausted: boolean;
  generation: number;
  memberId: string;
  orgId: string;
  source: string;
};
type Snapshot = {
  amount: number;
  generation: number;
  held: number | null;
  memberId: string;
  orgId: string;
  pending: boolean;
  spent: number | null;
};

export function resolveOrgQuotaAction(
  failure: OrgQuotaFailure | undefined,
  verified: Verification | null,
  current: Snapshot | null,
): 'none' | 'view_pending' | 'request_initial' | 'request_increase' {
  if (
    !failure ||
    !verified ||
    !current ||
    current.spent === null ||
    current.held === null ||
    verified.source !== 'organization' ||
    verified.code !== failure.code ||
    verified.memberId !== current.memberId ||
    verified.generation !== current.generation ||
    verified.orgId !== current.orgId ||
    verified.amount !== current.amount
  )
    return 'none';
  if (current.pending) return 'view_pending';
  if (verified.base === 0 && current.amount === 0 && current.held === 0) return 'request_initial';
  return failure.code === 'MEMBER_BUDGET_UNFUNDED' &&
    verified.base > 0 &&
    verified.exhausted &&
    current.amount > 0 &&
    current.held === 0 &&
    current.spent >= current.amount
    ? 'request_increase'
    : 'none';
}
