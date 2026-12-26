// @vitest-environment node
import { getTestDB } from '@lobechat/database/test-utils';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { cleanupAicoTables, seedUsers } from '@/database/models/__tests__/aico.phase2.helpers';
import { agentOperations } from '@/database/schemas/agentOperations';
import {
  aicoLedgerState,
  memberBudgets,
  orgAnalysisFees,
  organizationMembers,
  organizations,
  organizationTeamMembers,
  organizationTeams,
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

import { collectAnalysisFees } from '../analysisFees';
import { clock } from '../classifierClock';
import { deploymentPin } from '../orgAiDeployment';
import * as provider from '../orgAiProvider';
import { calibrationPin, classifierInstruction } from '../usageClassifierService';
import { type ApprovedClassifier, runClassifierWorker } from '../usageClassifierWorker';
import { linkOrganizationTurn } from '../usageTurnLinks';

const alert = vi.hoisted(() => vi.fn(async () => ({ sent: true })));
vi.mock('../../securityAlert', () => ({ sendSecurityAlert: alert }));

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
  vi.spyOn(provider, 'configuredClassifier').mockReturnValue(fixture());
  vi.spyOn(clock, 'now').mockReturnValue(
    sql`((e.reporting_date+1)::timestamp AT TIME ZONE o.reporting_time_zone)`,
  );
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
    reportingDate: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tehran' }).format(now - 1000),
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
  vi.restoreAllMocks();
  flags.AICO_ORG_REPORTS_ENABLED = true;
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

it.each(['AICO_ORG_CLASSIFIER_MODEL_ENABLED', 'AICO_ORG_REPORTS_ENABLED'] as const)(
  'does not retain a private turn pointer when %s is off',
  async (key) => {
    await db.delete(orgUsageTurnLinks);
    flags[key] = false;
    await linkOrganizationTurn(db, {
      turnId: 'turn-example',
      userId: 'a',
      orgId: 'org',
      orgMemberId: 'a',
      holdId: 'held',
    });
    expect(await db.select().from(orgUsageTurnLinks)).toEqual([]);
  },
);

it('does no work without approval, an isolated credential, funding and an enabled adapter', async () => {
  const predict = vi.fn(async () => valid);
  const adapter = fixture(predict);
  vi.mocked(provider.configuredClassifier).mockRestore();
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
      windowKey: expect.stringMatching(/^turn-v2:[0-9a-f]{64}$/),
    },
  ]);
  expect(await budget()).toMatchObject([{ reserved: 40 }]);
  expect(await jobs()).toMatchObject([{ state: 'done', attempts: 1, leaseId: null }]);
  expect(JSON.stringify([await jobs(), await publications()])).not.toContain('never store');
});

async function addSecondHold(autoSelected = false) {
  const [hold] = await db.select().from(usageHolds).where(eq(usageHolds.id, 'held'));
  const [log] = await db.select().from(usageLogs).where(eq(usageLogs.id, 'paid'));
  const [event] = await db
    .select()
    .from(orgUsageEvents)
    .where(eq(orgUsageEvents.operationId, 'hold:held'));
  const changes = { autoSelected, authorizedAt: new Date(hold.authorizedAt!.getTime() + 1) };
  await db.insert(usageHolds).values({ ...hold, ...changes, id: 'retry' });
  await db.insert(usageLogs).values({ ...log, ...changes, id: 'paid-again', holdId: 'retry' });
  await db.insert(orgUsageEvents).values({
    ...event,
    ...changes,
    operationId: 'hold:retry',
    holdId: 'retry',
    usageLogId: 'paid-again',
  });
  await linkOrganizationTurn(db, {
    turnId: 'turn-example',
    orgId: 'org',
    orgMemberId: 'a',
    userId: 'a',
    holdId: 'retry',
  });
}

it('publishes both charges but classifies and reserves only once per identical prompt in a run', async () => {
  await addSecondHold();
  flags.AICO_ORG_CLASSIFIER_DAILY_MICRO_USD = 40;
  const predict = vi.fn(async () => valid);
  expect(await runClassifierWorker(db, fixture(predict))).toMatchObject({ published: 2 });
  expect(predict).toHaveBeenCalledOnce();
  expect(await budget()).toMatchObject([{ reserved: 40 }]);
  expect((await jobs()).map(({ state }) => state)).toEqual(['done', 'done']);
  const results = await publications();
  expect(results.map(({ operationId }) => operationId).sort()).toEqual(['hold:held', 'hold:retry']);
  expect(results.every(({ category }) => category === valid.category)).toBe(true);
  expect(new Set(results.map(({ windowKey }) => windowKey))).toHaveLength(1);
});

it('revalidates scope and does not reuse a result across routing changes', async () => {
  await addSecondHold(true);
  const predict = vi.fn(async () => valid);
  expect(await runClassifierWorker(db, fixture(predict))).toMatchObject({ published: 2 });
  expect(predict).toHaveBeenCalledTimes(2);
  expect(await budget()).toMatchObject([{ reserved: 80 }]);
  expect(new Set((await publications()).map(({ windowKey }) => windowKey))).toHaveLength(1);
});

it('does not reuse a previous result when a second hold loses settlement evidence', async () => {
  await addSecondHold();
  await db.insert(orgClassifierJobs).values([
    { operationId: 'hold:held', version: 1, dueAt: new Date(0) },
    { operationId: 'hold:retry', version: 1, dueAt: new Date(1000) },
  ]);
  const predict = vi.fn(async () => {
    await db
      .update(usageLogs)
      .set({ settlementStatus: 'pending' })
      .where(eq(usageLogs.id, 'paid-again'));
    return valid;
  });
  expect(await runClassifierWorker(db, fixture(predict))).toMatchObject({ published: 1 });
  expect(await publications()).toMatchObject([{ operationId: 'hold:held' }]);
  expect(await jobs()).toContainEqual(
    expect.objectContaining({ operationId: 'hold:retry', failure: 'input' }),
  );
  expect(predict).toHaveBeenCalledOnce();
  expect(await budget()).toMatchObject([{ reserved: 40 }]);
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
  alert.mockClear();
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
  expect(alert).toHaveBeenCalledOnce();
  expect(alert).toHaveBeenCalledWith(
    db,
    expect.objectContaining({
      type: 'org.classifier.backlog',
      details: { backlog: 1, version: 1 },
    }),
  );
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

it('reserves platform credit before configured transport and publishes only verified labels once', async () => {
  vi.mocked(provider.configuredClassifier).mockRestore();
  const manifest = {
    ...fixture().policy,
    origin: 'https://regional.example.test',
    calibrationId: 'a'.repeat(64),
  };
  const config = {
    AICO_ORG_CLASSIFIER_API_KEY: crypto.randomUUID(),
    AICO_ORG_CLASSIFIER_CALIBRATION_PIN: calibrationPin(manifest),
    AICO_ORG_CLASSIFIER_DEPLOYMENT_PIN: deploymentPin('classifier', manifest),
    AICO_ORG_CLASSIFIER_PROVIDER_POLICY: JSON.stringify(manifest),
  };
  Object.assign(flags, config);
  let beforeDispatch: unknown;
  const transport = vi.fn(async (_url: string, _init: RequestInit) => {
    beforeDispatch = await budget();
    return Response.json({
      model: manifest.model,
      usage: { total_tokens: 100 },
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(valid) } }],
    });
  });
  vi.stubGlobal('fetch', transport);
  try {
    expect(await runClassifierWorker(db)).toMatchObject({ enabled: true, published: 1 });
    expect(await runClassifierWorker(db)).toMatchObject({ enabled: true, published: 0 });
    expect(transport).toHaveBeenCalledOnce();
    expect(beforeDispatch).toMatchObject([{ reserved: 40 }]);
    const body = JSON.parse(String(transport.mock.calls[0][1].body));
    expect(body.messages).toEqual([
      { role: 'system', content: classifierInstruction },
      { role: 'user', content: 'never store this text' },
    ]);
    expect(await publications()).toMatchObject([{ source: 'model', category: 'learning' }]);
    expect(JSON.stringify([await publications(), await jobs()])).not.toContain('never store');
  } finally {
    vi.unstubAllGlobals();
    for (const key of Object.keys(config)) Reflect.deleteProperty(flags, key);
  }
});

it('waits for local midnight and never bills duplicate holds for a single prompt', async () => {
  await addSecondHold();
  const predict = vi.fn(async () => ({ result: valid, micro: 7 }));
  const adapter = fixture(predict);
  adapter.policy.funding = 'member';
  vi.mocked(clock.now).mockReturnValueOnce(sql`e.authorized_at`);
  await runClassifierWorker(db, adapter);
  expect(predict).not.toHaveBeenCalled();
  expect(await jobs()).toEqual([]);
  await runClassifierWorker(db, adapter);
  await runClassifierWorker(db, adapter);
  expect(predict).toHaveBeenCalledOnce();
  expect(await db.select().from(orgAnalysisFees)).toMatchObject([
    { micro: 7, logId: null, orgId: 'org', memberId: 'a', budgetId: 'budget-a', epoch: 0 },
  ]);
});

it('refuses unmeasured member charges', async () => {
  const adapter = fixture();
  adapter.policy.funding = 'member';
  await runClassifierWorker(db, adapter);
  expect(await db.select().from(orgAnalysisFees)).toEqual([]);
  expect(await publications()).toEqual([]);
});

it('charges the original grant once after a successful next-day chat, respecting reserved funds', async () => {
  await db
    .insert(organizationTeams)
    .values({ id: 'blue', orgId: 'org', slug: 'blue', name: 'blue' });
  await db.insert(organizationTeamMembers).values({ teamId: 'blue', orgMemberId: 'a' });
  await db.insert(memberBudgets).values({
    id: 'budget-a',
    orgId: 'org',
    orgMemberId: 'a',
    periodAmountMicroUsd: 110,
    settledUsageMicroUsd: 100,
    heldMicroUsd: 5,
  });
  await db
    .insert(aicoLedgerState)
    .values({ id: 'default', snapshotCompletedAt: new Date() })
    .onConflictDoUpdate({
      target: aicoLedgerState.id,
      set: { snapshotCompletedAt: new Date(), paused: false },
    });
  const pending = {
    orgId: 'org',
    memberId: 'a',
    teamId: 'blue',
    generation: 1,
    epoch: 0,
    budgetId: 'budget-a',
    zoneVersion: 1,
    model: 'deepseek',
    micro: 7,
    day: sql`(now() AT TIME ZONE 'Asia/Tehran')::date-1`,
  };
  await db.insert(orgAnalysisFees).values([
    { ...pending, sample: 'eligible' },
    { ...pending, epoch: 1, sample: 'different-cycle' },
    { ...pending, generation: 2, sample: 'rejoined' },
  ]);
  expect(await db.transaction(collectAnalysisFees)).toBe(0);
  await db.update(memberBudgets).set({ heldMicroUsd: 0 });
  await db.update(usageLogs).set({ settlementStatus: 'pending' });
  expect(await db.transaction(collectAnalysisFees)).toBe(0);
  await db.update(usageLogs).set({ settlementStatus: 'synchronized' });
  // An exhausted grant at the front of the queue must not block a funded one.
  await db.insert(organizationMembers).values({
    id: 'owner-member',
    orgId: 'org',
    userId: 'owner',
    role: 'member',
    status: 'active',
  });
  await db.insert(organizationTeamMembers).values({ teamId: 'blue', orgMemberId: 'owner-member' });
  await db.insert(memberBudgets).values({
    id: 'aaa-empty',
    orgId: 'org',
    orgMemberId: 'owner-member',
    periodAmountMicroUsd: 1,
    settledUsageMicroUsd: 1,
  });
  const [log] = await db.select().from(usageLogs);
  const [event] = await db.select().from(orgUsageEvents);
  const exhausted = { budgetId: 'aaa-empty', orgMemberId: 'owner-member', holdId: 'blocked' };
  await db.insert(usageLogs).values({ ...log, ...exhausted, id: 'blocked-log', userId: 'owner' });
  await db
    .insert(orgUsageEvents)
    .values({ ...event, ...exhausted, operationId: 'blocked-event', usageLogId: 'blocked-log' });
  await db.insert(orgAnalysisFees).values(
    Array.from({ length: 500 }, (_, i) => ({
      ...pending,
      memberId: 'owner-member',
      budgetId: 'aaa-empty',
      sample: 'blocked-' + i,
    })),
  );
  expect(await db.transaction(collectAnalysisFees)).toBe(1);
  expect(await db.transaction(collectAnalysisFees)).toBe(0);
  expect(await db.select().from(memberBudgets).orderBy(memberBudgets.id)).toMatchObject([
    { settledUsageMicroUsd: 1 },
    { settledUsageMicroUsd: 107 },
  ]);
  expect(
    await db.select().from(orgAnalysisFees).where(eq(orgAnalysisFees.logId, 'paid')),
  ).toMatchObject([{ sample: 'eligible' }]);
  expect(await db.select().from(usageLogs).where(eq(usageLogs.id, 'paid'))).toMatchObject([
    { costMicroUsd: 100 },
  ]);
  // A receipt at 23:59 must still qualify on the first tick after a two-day outage.
  const late = {
    holdId: 'late',
    reportingDate: sql`(now() AT TIME ZONE 'Asia/Tehran')::date-3`,
    authorizedAt: sql`((now() AT TIME ZONE 'Asia/Tehran')::date - interval '2 days 1 minute') AT TIME ZONE 'Asia/Tehran'`,
  };
  await db.insert(usageLogs).values({ ...log, ...late, id: 'late-log' });
  await db.insert(orgUsageEvents).values({
    ...event,
    ...late,
    operationId: 'late-event',
    usageLogId: 'late-log',
    completedAt: late.authorizedAt,
  });
  await db.insert(orgAnalysisFees).values({
    ...pending,
    day: sql`(now() AT TIME ZONE 'Asia/Tehran')::date-4`,
    sample: 'late-fee',
    micro: 2,
  });
  expect(await db.transaction(collectAnalysisFees)).toBe(1);
  expect(await db.transaction(collectAnalysisFees)).toBe(0);
  expect(
    await db.select().from(orgAnalysisFees).where(eq(orgAnalysisFees.logId, 'late-log')),
  ).toMatchObject([{ sample: 'late-fee' }]);
  expect(
    await db.select().from(memberBudgets).where(eq(memberBudgets.id, 'budget-a')),
  ).toMatchObject([{ settledUsageMicroUsd: 109 }]);
});
