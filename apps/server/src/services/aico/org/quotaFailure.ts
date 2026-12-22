import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import type { OrgQuotaFailure } from '@lobechat/types';

export interface QuotaSubject {
  generation: number;
  memberId: string;
  orgId: string;
  userId: string;
}

// Match an error to the same active membership without placing organization
// identifiers or financial data in potentially shared messages or media.
function proofFor(subject: QuotaSubject, code: string, nonce: string) {
  const key = process.env.KEY_VAULTS_SECRET?.trim();
  if (
    !key ||
    !subject.orgId ||
    !subject.memberId ||
    !subject.userId ||
    !Number.isSafeInteger(subject.generation) ||
    subject.generation < 1
  )
    return;
  return createHmac('sha256', key)
    .update(
      JSON.stringify([
        'panachat:org-quota-failure:v1',
        subject.userId,
        subject.orgId,
        subject.memberId,
        subject.generation,
        code,
        nonce,
      ]),
    )
    .digest('base64url');
}

export function issueQuotaFailure(
  subject: QuotaSubject,
  code: string,
): OrgQuotaFailure | undefined {
  if (code !== 'MEMBER_BUDGET_UNFUNDED' && code !== 'MEMBER_BUDGET_NOT_ALLOCATED') return;
  const nonce = randomUUID();
  const proof = proofFor(subject, code, nonce);
  if (proof) return { code, nonce, proof };
}

export function matchesQuotaFailure(subject: QuotaSubject, evidence: OrgQuotaFailure) {
  const expected = proofFor(subject, evidence.code, evidence.nonce);
  if (!expected) return false;
  const value = Buffer.from(evidence.proof);
  return value.length === expected.length && timingSafeEqual(value, Buffer.from(expected));
}
