// @vitest-environment node
import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { cleanupAicoTables, seedUsers } from '@/database/models/__tests__/aico.phase2.helpers';
import { agentOperations } from '@/database/schemas/agentOperations';
import {
  organizationMembers,
  organizations,
  orgClassifierBudgetDays,
  orgClassifierJobs,
  orgUsageClassifications,
  orgUsageEvents,
  orgUsageTurnLinks,
  usageHolds,
  usageLogs,
} from '@/database/schemas/aicoOrganization';
import { messages } from '@/database/schemas/message';
import { topics } from '@/database/schemas/topic';

import { type ApprovedClassifier, runClassifierWorker } from '../usageClassifierWorker';
import { linkOrganizationTurn } from '../usageTurnLinks';

const flags = vi.hoisted(() => ({
  AICO_ORG_CLASSIFIER_MODEL_ENABLED: true,
  AICO_ORG_CLASSIFIER_APPROVAL_ID: 'fixture',
  AICO_ORG_CLASSIFIER_CREDENTIAL_REF: 'fixture-ref',
  AICO_ORG_CLASSIFIER_DAILY_MICRO_USD: 100,
  AICO_ORG_USAGE_ATTRIBUTION: true,
  AICO_ORG_WORKSPACE: true,
  AICO_ORG_REPORTS_ENABLED: true,
  AICO_ORG_CLASSIFIER_ENABLED: true,
}));
vi.mock('@/envs/aico', () => ({ aicoEnv: flags }));

const db = await getTestDB();
const clean = async () => {
  await db.delete(orgClassifierBudgetDays);
  await db.delete(agentOperations).where(eq(agentOperations.id, 'turn-example'));
  await db.delete(orgUsageTurnLinks);
  await cleanupAicoTables(db);
};
beforeEach(async () => {
  await clean();
  await seedUsers(
    db,
    ['owner', 'a'].map((id) => ({ id, email: id + '@example.com' })),
  );
  await db.insert(organizations).values({
    id: 'org',
    name: 'org',
    slug: 'org',
    ownerUserId: 'owner',
    reportingTimeZone: 'Asia/Tehran',
    alertSettings: { weekly: true, balance: true },
    reportingTimeZoneVersion: 1,
  });

  await db
    .insert(organizationMembers)
    .values({ id: 'a', userId: 'a', orgId: 'org', role: 'member', status: 'active' });
  const now = Date.now();
  await db
    .update(organizationMembers)
    .set({ joinedAt: new Date(now - 10000) })
    .where(eq(organizationMembers.id, 'a'));
  await db.insert(topics).values({ id: 'test-topic', userId: 'a' });
  await db.insert(messages).values({
    id: 'user-a',
    topicId: 'test-topic',
    userId: 'a',
    role: 'user',
    content: 'never store this text',
    createdAt: new Date(now - 3000),
    updatedAt: new Date(now - 3000),
  });
  const turn = {
    turnId: 'turn-example',
    orgId: 'org',
    orgMemberId: 'a',
    userId: 'a',
    holdId: 'held',
  };
  await db.insert(agentOperations).values({
    id: turn.turnId,
    userId: 'a',
    topicId: 'test-topic',
    status: 'running',
    appContext: { sourceMessageId: 'user-a' },
    trigger: 'chat',
    createdAt: new Date(now - 2000),
    modelRuntimeConfig: {
      aicoFreshTurn: true,
      aicoBilling: { source: 'organization', organizationId: 'org' },
    },
  });
  const at = {
    orgId: 'org',
    orgMemberId: 'a',
    memberGeneration: 1,
    reportingDate: '2026-02-10',
    reportingTimeZoneVersion: 1,
    teamId: 'blue',
    authorizedAt: new Date(now - 1000),
    budgetId: 'budget-a',
    budgetEpoch: 0,
    mode: 'enforce',
    operation: 'chat',
    autoSelected: false,
  };
  await db.insert(usageHolds).values({
    ...at,
    id: 'held',
    status: 'settled',
    settleReason: 'usage',
    chargedMicroUsd: 100,
    multiplierBp: 10000,
    userId: 'a',
    subjectType: 'budget',
    modelId: 'model',
    unit: 'billed',
    billingSource: 'organization',
    expiresAt: new Date(now + 60000),
  });

  await db.insert(usageLogs).values({
    ...at,
    userId: 'a',
    modelId: 'model',
    id: 'paid',
    holdId: 'held',
    billingSource: 'organization',
    settlementStatus: 'synchronized',
    costMicroUsd: 100,
  });
  await db.insert(orgUsageEvents).values({
    ...at,
    operationId: 'hold:held',
    holdId: 'held',
    usageLogId: 'paid',
    outcome: 'usage',
    completedAt: new Date(),
  });
  await linkOrganizationTurn(db, turn);
});
afterEach(async () => {
  flags.AICO_ORG_CLASSIFIER_MODEL_ENABLED = true;
  flags.AICO_ORG_CLASSIFIER_DAILY_MICRO_USD = 100;
  await clean();
});
const valid = {
  category: 'learning',
  confidence: 0.95,
  complexity: 'medium',
  workRelevance: 'work',
};
function fixture(predict: ApprovedClassifier['predict'] = async () => valid): ApprovedClassifier {
  return {
    predict,
    policy: {
      approvalId: 'fixture',
      credentialRef: 'fixture-ref',
      model: 'local',
      provider: 'fake',
      region: 'fixture',
      funding: 'platform',
      retention: false,
      training: false,
      threshold: 0.8,
      maxMicroUsd: 40,
      version: 1,
      attemptLimit: 2,
    },
  };
}
const jobs = () => db.select().from(orgClassifierJobs);
const publications = () => db.select().from(orgUsageClassifications);
const budget = () => db.select().from(orgClassifierBudgetDays);
const advance = () => db.update(orgClassifierJobs).set({ dueAt: new Date(0) });

it('does no work without approval, an isolated credential, funding and an enabled adapter', async () => {
  const predict = vi.fn(async () => valid);
  const adapter = fixture(predict);
  expect(await runClassifierWorker(db)).toEqual({ enabled: false });
  for (const mismatch of [
    { approvalId: 'stale' },
    { credentialRef: 'other' },
    { retention: true },
    { training: true },
    { threshold: 0 },
    { maxMicroUsd: 101 },
  ]) {
    expect(
      await runClassifierWorker(db, {
        predict,
        policy: { ...adapter.policy, ...mismatch },
      } as ApprovedClassifier),
    ).toEqual({ enabled: false });
  }
  flags.AICO_ORG_CLASSIFIER_MODEL_ENABLED = false;
  expect(await runClassifierWorker(db, adapter)).toEqual({ enabled: false });
  expect(predict).not.toHaveBeenCalled();
  expect(await jobs()).toEqual([]);
  expect(await budget()).toEqual([]);
});

it('publishes only labels once per sealed event, without identifiers in the payload or text in analytics', async () => {
  const predict = vi.fn(async (_input: Parameters<ApprovedClassifier['predict']>[0]) => valid);
  const adapter = fixture(predict);
  expect(await runClassifierWorker(db, adapter)).toMatchObject({
    published: 1,
    alert: false,
    backlog: 0,
  });
  expect(await runClassifierWorker(db, adapter)).toMatchObject({ published: 0 });
  expect(predict).toHaveBeenCalledTimes(1);
  expect(predict.mock.calls[0][0]).toEqual({
    text: 'never store this text',
    instruction: expect.any(String),
    signal: expect.anything(),
  });
  expect(await publications()).toMatchObject([
    {
      category: 'learning',
      confidenceBp: 9500,
      source: 'model',
      windowKey: expect.stringMatching(/^[0-9a-f]{64}$/),
    },
  ]);
  expect(await budget()).toMatchObject([{ reserved: 40 }]);
  expect(await jobs()).toMatchObject([{ state: 'done', attempts: 1, leaseId: null }]);
  expect(JSON.stringify([await jobs(), await publications()])).not.toContain('never store');
});

it('retries invalid labels with backoff and keeps diagnostics and provider errors private', async () => {
  const adapter = fixture(async ({ text }) => ({ ...valid, explanation: text }));
  expect(await runClassifierWorker(db, adapter)).toMatchObject({ published: 0, backlog: 1 });
  expect(await jobs()).toMatchObject([{ state: 'pending', failure: 'invalid', attempts: 1 }]);
  await advance();
  await runClassifierWorker(
    db,
    fixture(async ({ text }) => {
      throw new Error(text);
    }),
  );
  await advance();
  await runClassifierWorker(db, adapter);
  expect(await jobs()).toMatchObject([{ state: 'failed', failure: 'provider', attempts: 2 }]);
  expect(JSON.stringify(await jobs())).not.toContain('never store');
  expect(await budget()).toMatchObject([{ reserved: 80 }]);
  expect(await publications()).toEqual([]);
});

it('keeps uncertain attempts reserved and blocks spending above the global daily cap', async () => {
  flags.AICO_ORG_CLASSIFIER_DAILY_MICRO_USD = 79;
  await runClassifierWorker(
    db,
    fixture(async () => null),
  );
  await advance();
  const predict = vi.fn(async () => valid);
  await runClassifierWorker(db, fixture(predict));
  expect(predict).not.toHaveBeenCalled();
  expect(await jobs()).toMatchObject([{ state: 'failed', failure: 'budget' }]);
  expect(await budget()).toMatchObject([{ reserved: 40 }]);
});

it('discards stale lease results and recovers a lease without double publishing', async () => {
  await runClassifierWorker(
    db,
    fixture(async () => {
      await db.update(orgClassifierJobs).set({ leaseId: crypto.randomUUID() });
      return valid;
    }),
  );
  expect(await publications()).toEqual([]);
  expect(await jobs()).toMatchObject([{ state: 'leased', attempts: 1 }]);
  await advance();
  await runClassifierWorker(
    db,
    fixture(async () => ({ ...valid, confidence: 0.1 })),
  );
  expect(await publications()).toMatchObject([
    { category: 'unknown', workRelevance: 'unknown', complexity: 'unknown' },
  ]);
  expect(await jobs()).toMatchObject([{ state: 'done', attempts: 2 }]);
});

it('drops a result after an edit in flight', async () => {
  await runClassifierWorker(
    db,
    fixture(async () => {
      await db.update(messages).set({ content: 'edited' }).where(eq(messages.id, 'user-a'));
      return valid;
    }),
  );
  expect(await jobs()).toMatchObject([{ state: 'failed', failure: 'input' }]);
  expect(await publications()).toEqual([]);
});

it.each([
  'personal',
  'deleted',
  'oversized',
  'generation',
  'tenant',
  'settlement',
  'expired',
  'amount',
  'route',
  'clock',
  'assistant',
])('never dispatches %s inputs', async (kind) => {
  if (kind === 'personal')
    await db
      .update(agentOperations)
      .set({ modelRuntimeConfig: { aicoFreshTurn: true, aicoBilling: { source: 'personal' } } });
  if (kind === 'deleted') await db.update(messages).set({ isDeleted: true });
  if (kind === 'oversized') await db.update(messages).set({ content: 'x'.repeat(8193) });
  if (kind === 'generation') await db.update(organizationMembers).set({ membershipGeneration: 2 });
  if (kind === 'tenant') await db.update(orgUsageTurnLinks).set({ orgMemberId: 'owner' });
  if (kind === 'settlement') await db.update(usageLogs).set({ settlementStatus: 'pending' });
  if (kind === 'amount') await db.update(usageLogs).set({ costMicroUsd: 99 });
  if (kind === 'route') await db.update(usageLogs).set({ autoSelected: true });
  if (kind === 'clock') await db.update(usageHolds).set({ authorizedAt: new Date(0) });
  if (kind === 'assistant') await db.update(usageLogs).set({ assistantId: 'other' });
  if (kind === 'expired') await db.update(orgUsageTurnLinks).set({ expiresAt: new Date(0) });
  const predict = vi.fn(async () => valid);
  await runClassifierWorker(db, fixture(predict));
  expect(predict).not.toHaveBeenCalled();
  expect(await publications()).toEqual([]);
  expect(await budget()).toEqual([]);
});

it('alerts only on old backlog and skips jobs with a live lease', async () => {
  const predict = vi.fn(async () => valid);
  await db.insert(orgClassifierJobs).values({
    operationId: 'hold:held',
    version: 1,
    createdAt: new Date(Date.now() - 11 * 60_000),
    dueAt: new Date(Date.now() + 60_000),
    leaseId: crypto.randomUUID(),
    state: 'leased',
    attempts: 1,
  });
  expect(await runClassifierWorker(db, fixture(predict))).toMatchObject({
    alert: true,
    backlog: 1,
    published: 0,
  });
  expect(predict).not.toHaveBeenCalled();
  expect(await budget()).toEqual([]);
});

it('ignores a result when platform approval is switched off during a request', async () => {
  await runClassifierWorker(
    db,
    fixture(async () => {
      flags.AICO_ORG_CLASSIFIER_MODEL_ENABLED = false;
      return valid;
    }),
  );
  expect(await publications()).toEqual([]);
  expect(await jobs()).toMatchObject([{ state: 'failed', failure: 'expired' }]);
});

it('does not dispatch overlapping worker claims for the same job', async () => {
  const competing = vi.fn(async () => valid);
  await runClassifierWorker(
    db,
    fixture(async () => {
      await runClassifierWorker(db, fixture(competing));
      return valid;
    }),
  );
  expect(competing).not.toHaveBeenCalled();
  expect(await publications()).toHaveLength(1);
  expect(await budget()).toMatchObject([{ reserved: 40 }]);
});

it('aborts an unresponsive provider and reserves the attempt without publishing', async () => {
  let aborted = false;
  const adapter = fixture(
    ({ signal }) =>
      new Promise<never>(() => {
        signal.addEventListener('abort', () => {
          aborted = true;
        });
      }),
  );
  await runClassifierWorker(db, adapter);
  expect(aborted).toBe(true);
  expect(await jobs()).toMatchObject([{ state: 'pending', failure: 'timeout', attempts: 1 }]);
  expect(await publications()).toEqual([]);
  expect(await budget()).toMatchObject([{ reserved: 40 }]);
}, 15000);
