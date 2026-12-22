// @vitest-environment node
import { randomUUID } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatErrorEventData } from '@/server/modules/AgentRuntime/formatErrorEventData';
import { createVideoTaskSubmitError } from '@/server/routers/lambda/video/error';

import { AicoManagedPolicyError } from '../managedPolicy';
import { issueQuotaFailure, matchesQuotaFailure } from './quotaFailure';

vi.mock('@/envs/aico', () => ({ aicoEnv: { AICO_ORG_WORKSPACE: true } }));

const subject = { orgId: 'original', memberId: 'member', generation: 1, userId: 'caller' };
const code = 'MEMBER_BUDGET_UNFUNDED';
beforeEach(() => {
  vi.stubEnv('KEY_VAULTS_SECRET', randomUUID());
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('quota failure scope', () => {
  it('binds proof to the exact actor, tenant, membership generation, failure and code', () => {
    const proof = issueQuotaFailure(subject, code)!;
    expect(matchesQuotaFailure(subject, proof)).toBe(true);
    for (const change of [
      { orgId: 'foreign' },
      { generation: 2 },
      { userId: 'other' },
      { memberId: 'other' },
    ]) {
      expect(matchesQuotaFailure({ ...subject, ...change }, proof)).toBe(false);
    }
    expect(matchesQuotaFailure(subject, { ...proof, nonce: randomUUID() })).toBe(false);
    expect(matchesQuotaFailure(subject, { ...proof, code: 'MEMBER_BUDGET_NOT_ALLOCATED' })).toBe(
      false,
    );
    expect(issueQuotaFailure(subject, 'MANAGED_KEY_UNAVAILABLE')).toBeUndefined();
    vi.stubEnv('KEY_VAULTS_SECRET', undefined);
    expect(matchesQuotaFailure(subject, proof)).toBe(false);
    expect(issueQuotaFailure(subject, code)).toBeUndefined();
  });
  it('preserves validated evidence in chat and video while omitting it from general error serialization', () => {
    const error = new AicoManagedPolicyError(code, undefined, subject);
    const quotaFailure = error.quotaFailure;
    expect(quotaFailure).toBeDefined();
    expect(JSON.stringify(error)).not.toContain(quotaFailure!.proof);
    expect(formatErrorEventData(error, 'llm')).toMatchObject({
      body: { error: code, quotaFailure },
    });
    expect(createVideoTaskSubmitError(error).body).toEqual({ detail: code, quotaFailure });
    expect(createVideoTaskSubmitError(new Error(code)).body.quotaFailure).toBeUndefined();
  });
});
