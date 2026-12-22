import { describe, expect, it } from 'vitest';

import {
  batchQuotaFailure,
  readQuotaFailure,
  resolveOrgQuotaAction,
} from './resolveOrgQuotaAction';

const quotaFailure = {
  code: 'MEMBER_BUDGET_UNFUNDED',
  nonce: 'n'.repeat(36),
  proof: 'p'.repeat(43),
} as const;
const identity = { memberId: 'member', orgId: 'original', generation: 2 };
const verified = {
  ...identity,
  base: 100,
  amount: 100,
  exhausted: true,
  code: quotaFailure.code,
  source: 'organization',
};
const current = { ...identity, amount: 100, spent: 100, held: 0, pending: false };
const row = { task: { error: { body: { detail: quotaFailure.code, quotaFailure } } } };

describe('quota recovery for a verified failed operation', () => {
  it('uses the original payer after a wallet switch and redirects a second device to the existing request', () => {
    expect(resolveOrgQuotaAction(quotaFailure, verified, current)).toBe('request_increase');
    expect(resolveOrgQuotaAction(quotaFailure, verified, { ...current, pending: true })).toBe(
      'view_pending',
    );
    expect(resolveOrgQuotaAction(quotaFailure, verified, { ...current, orgId: 'new' })).toBe(
      'none',
    );
    expect(resolveOrgQuotaAction(quotaFailure, verified, { ...current, generation: 3 })).toBe(
      'none',
    );
  });
  it('does not treat withheld amounts as proof of available or exhausted funds', () => {
    for (const hidden of [{ held: null }, { spent: null }]) {
      expect(
        resolveOrgQuotaAction(quotaFailure, verified, { ...current, ...hidden, pending: true }),
      ).toBe('none');
    }
  });
  it('offers initial allocation only for verified missing or zero quota', () => {
    const missing = { ...quotaFailure, code: 'MEMBER_BUDGET_NOT_ALLOCATED' as const };
    const empty = { ...current, amount: 0, spent: 0 };
    expect(
      resolveOrgQuotaAction(
        missing,
        { ...verified, code: missing.code, base: 0, amount: 0 },
        empty,
      ),
    ).toBe('request_initial');
    expect(resolveOrgQuotaAction(quotaFailure, { ...verified, base: 0, amount: 0 }, empty)).toBe(
      'request_initial',
    );
    expect(resolveOrgQuotaAction(missing, { ...verified, code: missing.code }, current)).toBe(
      'none',
    );
  });
  it('withholds the action on missing verification, personal payer, transient holds, oversized requests and refreshed funds', () => {
    expect(resolveOrgQuotaAction(undefined, verified, current)).toBe('none');
    expect(resolveOrgQuotaAction(quotaFailure, null, current)).toBe('none');
    expect(resolveOrgQuotaAction(quotaFailure, verified, null)).toBe('none');
    expect(resolveOrgQuotaAction(quotaFailure, { ...verified, source: 'personal' }, current)).toBe(
      'none',
    );
    expect(resolveOrgQuotaAction(quotaFailure, { ...verified, exhausted: false }, current)).toBe(
      'none',
    );
    expect(resolveOrgQuotaAction(quotaFailure, verified, { ...current, spent: 90, held: 10 })).toBe(
      'none',
    );
    expect(resolveOrgQuotaAction(quotaFailure, verified, { ...current, amount: 200 })).toBe('none');
  });
  it('requires exact structured chat, image and video policy evidence, never provider prose or ambiguous batches', () => {
    const chat = { error: quotaFailure.code, quotaFailure };
    expect(readQuotaFailure(chat, 'aico')).toEqual(quotaFailure);
    expect(readQuotaFailure(chat, 'openai')).toBeUndefined();
    expect(readQuotaFailure({ error: quotaFailure.code }, 'aico')).toBeUndefined();
    expect(batchQuotaFailure([row], 'cheapvibecode')).toEqual(quotaFailure);
    expect(batchQuotaFailure([row, { task: {} }], 'cheapvibecode')).toBeUndefined();
    expect(batchQuotaFailure([row, row], 'cheapvibecode')).toBeUndefined();
    for (const code of [
      'USAGE_CONCURRENCY_LIMIT',
      'MEMBER_BUDGET_RENEWAL_BLOCKED',
      'MANAGED_KEY_UNAVAILABLE',
      'ORG_MEMBERSHIP_REQUIRED',
      'unknown',
    ]) {
      expect(
        readQuotaFailure({ error: code, quotaFailure: { ...quotaFailure, code } }, 'aico'),
      ).toBeUndefined();
    }
  });
});
