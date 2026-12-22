// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LobeChatDatabase } from '@/database/type';
import { aicoEnv } from '@/envs/aico';

import { runOrgAssistant } from './assistantRuntime';

const mocks = vi.hoisted(() => ({
  authoritative: vi.fn(),
  begin: vi.fn(),
  finish: vi.fn(),
  runtime: vi.fn(),
  chat: vi.fn(),
}));
vi.mock('@/database/models/organization/assistants', () => ({
  beginAssistantTurn: mocks.begin,
  finishAssistantTurn: mocks.finish,
}));
vi.mock('@/envs/aico', () => ({
  aicoEnv: {
    AICO_ORG_WORKSPACE: true,
    AICO_ORG_USAGE_ATTRIBUTION: true,
    AICO_ORG_ASSISTANT_RUNS: true,
  },
}));
vi.mock('@/server/services/aico/ledger/state', () => ({
  isLedgerAuthoritative: mocks.authoritative,
}));
vi.mock('@/server/modules/ModelRuntime', () => ({ initModelRuntimeFromDB: mocks.runtime }));

const db = { transaction: (fn: () => unknown) => fn() } as unknown as LobeChatDatabase;
const actor = 'caller';
const input = {
  id: 'assistant',
  orgId: 'tenant',
  requestId: 'request',
  prompt: 'test',
  version: 2,
  billingSource: 'organization' as const,
};
const orgAssistant = {
  model: 'allowed',
  id: input.id,
  orgId: input.orgId,
  version: 2,
  category: 'general',
  memberId: 'member',
  generation: 3,
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.authoritative.mockResolvedValue(true);
  mocks.begin.mockResolvedValue({
    turnId: 'turn',
    instructions: 'private',
    source: 'reference',
    model: 'allowed',
    orgAssistant,
    history: [],
  });
  mocks.runtime.mockResolvedValue({ chat: mocks.chat });
  mocks.chat.mockImplementation(async (_payload, options) => {
    options.callback.onFinal({ text: 'reply' });
    return new Response('reply');
  });
});
describe('organization-only assistant dispatch', () => {
  it('uses the resolved model and organization and returns only a reference', async () => {
    await expect(runOrgAssistant(db, actor, input)).resolves.toEqual({ id: 'turn' });
    expect(mocks.runtime.mock.calls[0][4]).toEqual({
      modelId: 'allowed',
      billingContext: { organizationId: 'tenant', source: 'organization' },
      orgAssistant,
    });
    expect(mocks.chat.mock.calls[0][0].messages).toEqual([
      { role: 'system', content: expect.stringContaining('reference') },
      { role: 'user', content: 'test' },
    ]);
    expect(mocks.finish).toHaveBeenCalledTimes(1);
  });
  it('rejects personal payments, disabled controls, stale assignments and missing ledger enforcement before dispatch', async () => {
    await expect(
      runOrgAssistant(db, actor, {
        ...input,
        billingSource: 'personal',
      } as unknown as typeof input),
    ).rejects.toThrow();
    for (const key of [
      'AICO_ORG_WORKSPACE',
      'AICO_ORG_USAGE_ATTRIBUTION',
      'AICO_ORG_ASSISTANT_RUNS',
    ]) {
      Object.assign(aicoEnv, { [key]: false });
      await expect(runOrgAssistant(db, actor, input)).rejects.toThrow();
      Object.assign(aicoEnv, { [key]: true });
    }
    mocks.authoritative.mockResolvedValueOnce(false);
    await expect(runOrgAssistant(db, actor, input)).rejects.toThrow();
    mocks.begin.mockRejectedValueOnce(new Error('revoked'));
    await expect(runOrgAssistant(db, actor, input)).rejects.toThrow();
    expect(mocks.runtime).not.toHaveBeenCalled();
  });
  it('does not retry with another payer or retain a partial provider response', async () => {
    mocks.chat.mockImplementationOnce(async (_payload, options) => {
      options.callback.onError({});
      options.callback.onFinal({ text: 'partial' });
      return new Response('partial');
    });
    await expect(runOrgAssistant(db, actor, input)).rejects.toThrow();
    expect(mocks.runtime).toHaveBeenCalledTimes(1);
    expect(mocks.finish).not.toHaveBeenCalled();
  });
});
