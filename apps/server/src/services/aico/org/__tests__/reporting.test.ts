// @vitest-environment node
import { createHash } from 'node:crypto';

import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { cleanupAicoTables, seedUsers } from '@/database/models/__tests__/aico.phase2.helpers';
import { agentOperations } from '@/database/schemas/agentOperations';
import { orgAssistants } from '@/database/schemas/aico/assistants';
import {
  memberBudgetCycles,
  memberBudgets,
  organizationMembers,
  organizations,
  organizationTeamAdmins,
  organizationTeamMembers,
  organizationTeams,
  orgAuditLogs,
  orgBudgetRequests,
  orgManagerLimits,
  orgManagerThreads,
  orgNotices,
  orgReportSchedules,
  orgUsageClassifications,
  orgUsageEvents,
  orgUsageTurnLinks,
  usageHolds,
  usageLogs,
} from '@/database/schemas/aicoOrganization';
import { messages } from '@/database/schemas/message';
import { topics } from '@/database/schemas/topic';

import {
  answerManager,
  askManager,
  chatWithManager,
  deleteManagerThread,
  readManagerHistory,
  requireManagerAnswer,
} from '../orgAiManagerService';
import { readRecommendations } from '../orgRecommendations';
import { authorizeReport, readOrgReport } from '../orgReportingService';
import { exportReport } from '../reportExport';
import { reportPreferences, runReportingJobs } from '../reportingJobs';
import { linkOrganizationTurn } from '../usageTurnLinks';

const flags = vi.hoisted(() => ({
  AICO_ORG_AI_MANAGER_CHAT_ENABLED: true,
  AICO_ORG_AI_MANAGER_DAILY_MICRO_USD: 100,
  AICO_ORG_AI_MANAGER_DAILY_TOKENS: 500,
  AICO_ORG_AI_MANAGER_MAX_TOKENS: 100,
  AICO_ORG_USAGE_ATTRIBUTION: true,
  AICO_ORG_CLASSIFIER_MODEL_ENABLED: true,
  AICO_ORG_WORKSPACE: true,
  AICO_ORG_REPORTS_ENABLED: true,
  AICO_ORG_CLASSIFIER_ENABLED: true,
  AICO_ORG_AI_MANAGER_ENABLED: true,
}));
vi.mock('@/envs/aico', () => ({ aicoEnv: flags }));

const db = await getTestDB();
const query = { orgId: 'org', from: '2026-02-10', to: '2026-02-10' };
const clean = async () => {
  await db.delete(agentOperations).where(eq(agentOperations.id, 'turn-example'));
  await db.delete(orgUsageTurnLinks);
  await db.delete(orgBudgetRequests);
  await db.delete(orgAuditLogs);
  await db.delete(orgNotices);
  await db.delete(organizationTeamAdmins);
  await cleanupAicoTables(db);
};
beforeEach(async () => {
  await clean();
  await seedUsers(
    db,
    ['owner', 'lead', 'a', 'b', 'c', 'outsider'].map((id) => ({ id, email: id + '@example.com' })),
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
    .insert(organizationTeams)
    .values(['blue', 'green'].map((id) => ({ id, orgId: 'org', name: id, slug: id })));
  await db.insert(organizationMembers).values(
    ['owner', 'lead', 'a', 'b', 'c'].map((id) => ({
      id,
      orgId: 'org',
      userId: id,
      role: id === 'owner' ? 'owner' : 'member',
      status: 'active',
    })),
  );
  await db
    .insert(organizationTeamMembers)
    .values(['a', 'b', 'c'].map((orgMemberId) => ({ orgMemberId, teamId: 'blue' })));
  await db.insert(organizationTeamAdmins).values({
    orgId: 'org',
    teamId: 'blue',
    orgMemberId: 'lead',
    generation: 1,
    appointedBy: 'owner',
  });
  await db.insert(memberBudgets).values({
    id: 'budget-a',
    orgId: 'org',
    orgMemberId: 'a',
    period: 'monthly',
    periodAmountMicroUsd: 1_000_000,
  });
});
afterEach(async () => {
  Object.assign(flags, {
    AICO_ORG_REPORTS_ENABLED: true,
    AICO_ORG_AI_MANAGER_ENABLED: true,
    AICO_ORG_CLASSIFIER_ENABLED: true,
  });
  await clean();
});

async function charge(
  id: string,
  member = 'a',
  teamId = 'blue',
  overrides: Partial<typeof usageLogs.$inferInsert> = {},
) {
  const at = {
    orgId: 'org',
    orgMemberId: member,
    memberGeneration: 1,
    reportingDate: query.from,
    reportingTimeZoneVersion: 1,
    teamId,
    authorizedAt: new Date('2026-02-09T21:00:00Z'),
    budgetId: 'budget-' + member,
    budgetEpoch: 0,
    holdId: id,
  };
  await db.insert(usageLogs).values({
    ...at,
    id,
    userId: member,
    modelId: 'model',
    costMicroUsd: 200000,
    settlementStatus: 'synchronized',
    billingSource: 'organization',
    ...overrides,
  });
  await db.insert(orgUsageEvents).values({
    ...at,
    operationId: id,
    usageLogId: id,
    mode: 'enforce',
    operation: 'image',
    outcome: 'usage',
    completedAt: new Date(),
  });
}
const report = (actor = 'owner', input: Parameters<typeof readOrgReport>[2] = query) =>
  db.transaction(async (tx) => (await readOrgReport(tx, actor, input)).report);

it('uses the historical team and local day, excludes personal and shadow costs and protects small cells', async () => {
  await charge('1');
  await charge('2');
  await charge('3', 'b');
  await charge('4', 'c');
  expect(await runReportingJobs(db)).toMatchObject({ classified: 4 });
  expect(await report()).toMatchObject({ requests: 4, withheld: 'small', breakdown: [] });
  await charge('5', 'c');
  expect(await runReportingJobs(db)).toMatchObject({ classified: 1 });
  expect(await runReportingJobs(db)).toMatchObject({ classified: 0 });
  const result = await report();
  expect(result).toMatchObject({
    requests: 5,
    micro: '1000000',
    displayUnit: 'usd',
    withheld: null,
    breakdown: [{ category: 'media', micro: '1000000', requests: 5, spendPercent: 100 }],
  });
  expect(await report('owner', { ...query, memberId: 'a' })).toMatchObject({
    requests: 2,
    breakdown: [],
    withheld: 'individual',
  });
  await charge('6', 'a', 'green');
  await charge('7', 'a', 'green', { billingSource: 'personal' });
  await charge('8', 'a', 'green', { settlementStatus: 'estimated' });
  await db
    .update(orgUsageEvents)
    .set({ mode: 'shadow' })
    .where(eq(orgUsageEvents.operationId, '6'));
  expect(await report()).toMatchObject({
    requests: 5,
    micro: '1000000',
    estimates: 1,
    estimated: '200000',
    unresolved: 1,
    breakdown: [],
  });
  expect(await report('lead')).toMatchObject({
    requests: 5,
    micro: '1000000',
    estimates: 0,
    unresolved: 0,
    canExport: false,
    displayUnit: 'pi',
  });
  await db
    .update(organizationTeamMembers)
    .set({ teamId: 'green' })
    .where(eq(organizationTeamMembers.orgMemberId, 'a'));
  await expect(report('lead', { ...query, memberId: 'a' })).rejects.toThrow();
  expect((await report('lead')).micro).toBe('1000000');
  expect(await db.select().from(orgUsageClassifications)).toHaveLength(5);
});

it('binds the report and AI citation to the viewer role even on an identical team and member scope', async () => {
  await charge('scope');
  const scope = { ...query, teamId: 'blue', memberId: 'a' };
  const delegated = await report('lead', scope);
  expect(delegated.displayUnit).toBe('pi');
  const forged = { ...scope, displayUnit: 'usd' };
  await expect(report('lead', forged)).rejects.toThrow();
  const answer = await db.transaction((tx) => askManager(tx, 'lead', scope, 'summary'));
  expect(answer.report).toMatchObject({ displayUnit: 'pi', revision: delegated.revision });
  await db
    .update(organizationMembers)
    .set({ role: 'admin' })
    .where(eq(organizationMembers.id, 'lead'));
  const promoted = await report('lead', scope);
  expect(promoted).toMatchObject({ displayUnit: 'usd', micro: delegated.micro, canExport: true });
  expect(promoted.revision).not.toBe(delegated.revision);
  await expect(exportReport(db, 'lead', scope, delegated.revision, 'pdf')).rejects.toThrow(
    'REPORT_CHANGED',
  );
});

it('denies a role change during export before recording a successful download', async () => {
  const owner = await report();
  const original = db.transaction.bind(db);
  const transactions = vi
    .spyOn(db, 'transaction')
    .mockImplementationOnce(async (callback, config) => {
      const result = await original(callback, config);
      // An owner transferring ownership can retain admin rights and the same scope.
      await db.update(organizations).set({ ownerUserId: 'a' }).where(eq(organizations.id, 'org'));
      await db
        .update(organizationMembers)
        .set({ role: 'admin' })
        .where(eq(organizationMembers.id, 'owner'));
      await db
        .update(organizationMembers)
        .set({ role: 'owner' })
        .where(eq(organizationMembers.id, 'a'));
      return result;
    });
  try {
    await expect(exportReport(db, 'owner', query, owner.revision, 'pdf')).rejects.toThrow(
      'ORG_REPORT_FORBIDDEN',
    );
    expect(transactions).toHaveBeenCalledTimes(2);
    expect(await db.select().from(orgAuditLogs)).toHaveLength(0);
  } finally {
    transactions.mockRestore();
  }
});

it('checks role, team, flag and revision for reports, exports and history', async () => {
  await expect(report('a')).rejects.toThrow();
  await expect(report('outsider')).rejects.toThrow();
  await expect(report('lead', { ...query, teamId: 'green' })).rejects.toThrow();
  await expect(report('owner', { ...query, to: '2025-12-01' })).rejects.toThrow();
  await charge('1');
  const owner = await report();
  const ask = await db.transaction((tx) => askManager(tx, 'owner', query, 'summary'));
  expect(ask.report.revision).toBe(owner.revision);
  expect(ask.report.displayUnit).toBe('usd');
  expect(ask.report).not.toHaveProperty('walletTokens');
  expect((await exportReport(db, 'owner', query, owner.revision, 'pdf')).data).toMatch(/^JVBER/);
  expect((await exportReport(db, 'owner', query, owner.revision, 'xlsx')).data).toMatch(/^UEs/);
  await expect(exportReport(db, 'lead', query, owner.revision, 'pdf')).rejects.toThrow();
  await charge('2');
  await expect(exportReport(db, 'owner', query, owner.revision, 'pdf')).rejects.toThrow(
    'REPORT_CHANGED',
  );
  const history = (user: string) =>
    db.transaction(async (tx) => readManagerHistory(tx, await authorizeReport(tx, user, query)));
  expect(await history('owner')).toHaveLength(1);
  expect(await history('lead')).toEqual([]);
  await db.transaction(async (tx) =>
    deleteManagerThread(tx, await authorizeReport(tx, 'owner', query), ask.threadId),
  );
  expect(await history('owner')).toEqual([]);
  flags.AICO_ORG_AI_MANAGER_ENABLED = false;
  await expect(history('owner')).rejects.toThrow();
  flags.AICO_ORG_REPORTS_ENABLED = false;
  await expect(report()).rejects.toThrow();
});

it('suppresses mixed-scope history and follow-ups after losing one assignment', async () => {
  await db.insert(organizationTeamAdmins).values({
    orgId: 'org',
    teamId: 'green',
    orgMemberId: 'lead',
    generation: 1,
    appointedBy: 'owner',
  });
  const { threadId } = await db.transaction((tx) =>
    askManager(tx, 'lead', query, 'recommendations'),
  );
  const history = () =>
    db.transaction(async (tx) => readManagerHistory(tx, await authorizeReport(tx, 'lead', query)));
  expect(await history()).toHaveLength(1);
  await db.transaction((tx) => askManager(tx, 'lead', query, 'trend', threadId));
  expect(await history()).toHaveLength(2);
  const first = (await history())[0];
  const open = () =>
    db.transaction(async (tx) =>
      requireManagerAnswer(tx, await authorizeReport(tx, 'lead', query), first.id, query),
    );
  await open();
  await db
    .update(organizationTeamAdmins)
    .set({ revokedAt: new Date() })
    .where(eq(organizationTeamAdmins.teamId, 'green'));
  expect(await history()).toEqual([]);
  await expect(open()).rejects.toThrow();
  await expect(
    db.transaction((tx) => askManager(tx, 'lead', query, 'trend', threadId)),
  ).rejects.toThrow();
  const recs = await db.transaction(async (tx) =>
    readRecommendations(tx, await authorizeReport(tx, 'lead', query)),
  );
  expect(recs.members).toMatchObject([{ decision: 'learning', memberId: 'a' }]);
  await db.insert(organizationTeamAdmins).values({
    orgId: 'org',
    teamId: 'green',
    orgMemberId: 'lead',
    generation: 1,
    appointedBy: 'owner',
  });
  expect(await history()).toEqual([]);
  await expect(open()).rejects.toThrow();
  await db.update(orgManagerThreads).set({ expiresAt: new Date(0) });
  flags.AICO_ORG_AI_MANAGER_ENABLED = false;
  expect(await runReportingJobs(db)).toMatchObject({ expired: 1 });
});

it('delivers one in-app alert per crossing and removes a revoked subscription', async () => {
  const set = (user: string) =>
    db.transaction((tx) =>
      reportPreferences(tx, user, 'org', { cadence: 'weekly', threshold: 1000 }),
    );
  await expect(set('lead')).rejects.toThrow();
  await set('owner');
  await db.update(orgReportSchedules).set({ createdAt: new Date(0) });
  expect(await runReportingJobs(db)).toMatchObject({ delivered: 2 });
  await set('owner');
  expect(await runReportingJobs(db)).toMatchObject({ delivered: 0 });
  await db.update(organizations).set({ walletBalanceMicroUsd: 2000 });
  await set('owner');
  expect(await runReportingJobs(db)).toMatchObject({ delivered: 0 });
  await db.update(organizations).set({ walletBalanceMicroUsd: 0 });
  await set('owner');
  expect(await runReportingJobs(db)).toMatchObject({ delivered: 1 });
  await set('owner');
  await db
    .update(organizationMembers)
    .set({ status: 'left' })
    .where(eq(organizationMembers.id, 'owner'));
  expect(await runReportingJobs(db)).toMatchObject({ delivered: 0 });
  expect(await db.select().from(orgReportSchedules)).toEqual([]);
});

it('links only fresh matching organization turns, and expires references when reports are paused', async () => {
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
    modelRuntimeConfig: { aicoFreshTurn: true, aicoBilling: { source: 'personal' } },
  });
  const at = {
    orgId: 'org',
    orgMemberId: 'a',
    memberGeneration: 1,
    reportingDate: query.from,
    reportingTimeZoneVersion: 1,
    teamId: 'blue',
    authorizedAt: new Date(now - 1000),
    budgetId: 'budget-a',
    budgetEpoch: 0,
    mode: 'enforce',
    operation: 'chat',
  };
  await db.insert(usageHolds).values({
    ...at,
    id: 'held',
    multiplierBp: 10000,
    userId: 'a',
    subjectType: 'budget',
    modelId: 'model',
    unit: 'billed',
    billingSource: 'organization',
    expiresAt: new Date(now + 60000),
  });
  await db.insert(orgUsageEvents).values({ ...at, operationId: 'event', holdId: 'held' });
  const read = () => db.select().from(orgUsageTurnLinks);
  await linkOrganizationTurn(db, turn);
  expect(await read()).toEqual([]);
  const payer = { source: 'organization', organizationId: 'org' };
  const mark = async (fresh: boolean) =>
    db
      .update(agentOperations)
      .set({ modelRuntimeConfig: { aicoFreshTurn: fresh, aicoBilling: payer } })
      .where(eq(agentOperations.id, turn.turnId));
  await mark(false);
  await linkOrganizationTurn(db, turn);
  expect(await read()).toEqual([]);
  await mark(true);
  await linkOrganizationTurn(db, { ...turn, userId: 'b' });
  await linkOrganizationTurn(db, { ...turn, orgId: 'other' });
  expect(await read()).toEqual([]);
  await linkOrganizationTurn(db, turn);
  await linkOrganizationTurn(db, turn);
  expect(await read()).toMatchObject([
    { messageId: 'user-a', topicId: 'test-topic', operationId: 'event', generation: 1 },
  ]);
  expect(JSON.stringify(await read())).not.toContain('never store');
  await db.update(orgUsageTurnLinks).set({ expiresAt: new Date(0) });
  await db.insert(orgBudgetRequests).values({
    orgId: 'org',
    orgMemberId: 'a',
    teamId: 'blue',
    generation: 1,
    kind: 'initial',
    expiresAt: new Date(0),
  });
  flags.AICO_ORG_REPORTS_ENABLED = false;
  expect(await runReportingJobs(db)).toMatchObject({ expired: 1 });
  expect(await db.select().from(orgBudgetRequests)).toMatchObject([{ status: 'expired' }]);
  await db.update(messages).set({ content: 'edited' }).where(eq(messages.id, 'user-a'));
  await linkOrganizationTurn(db, turn);
  expect(await read()).toEqual([]);
});

it('disables org-wide alerts independently of a saved personal preference', async () => {
  await db.update(organizations).set({ alertSettings: { balance: false, monthly: false } });
  await db.transaction((tx) =>
    reportPreferences(tx, 'owner', 'org', { cadence: 'monthly', threshold: 1000 }),
  );
  await db.update(orgReportSchedules).set({ createdAt: new Date(0) });
  expect(await runReportingJobs(db)).toMatchObject({ delivered: 0 });
});

it('reads a 1,000-member roster and recommendations across 50 teams with bounded queries', async () => {
  const ids = Array.from({ length: 1000 }, (_, i) => 'cohort-' + i);
  await seedUsers(
    db,
    ids.map((id) => ({ id, email: id + '@example.com' })),
  );
  await db
    .insert(organizationMembers)
    .values(ids.map((id) => ({ id, userId: id, status: 'active', orgId: 'org' })));
  const added = Array.from({ length: 49 }, (_, i) => 'extra-' + i);
  const teams = ['blue', ...added];
  await db
    .insert(organizationTeams)
    .values(added.map((id) => ({ id, orgId: 'org', name: id, slug: id })));
  await db.insert(organizationTeamAdmins).values(
    added.map((teamId) => ({
      orgId: 'org',
      teamId,
      orgMemberId: 'lead',
      generation: 1,
      appointedBy: 'owner',
    })),
  );
  await db.insert(memberBudgets).values(
    ids.map((orgMemberId) => ({
      id: 'budget-' + orgMemberId,
      orgId: 'org',
      orgMemberId,
      period: 'monthly',
      periodAmountMicroUsd: 1000000,
    })),
  );
  await db
    .insert(organizationTeamMembers)
    .values(ids.map((id, i) => ({ orgMemberId: id, teamId: teams[i % teams.length] })));
  await db.transaction(async (tx) => {
    const reads = vi.spyOn(tx, 'select');
    const raw = vi.spyOn(tx, 'execute');
    try {
      const result = await readOrgReport(tx, 'lead', query);
      expect(result.report.roster.members).toBe(1003);
      expect(reads.mock.calls.length + raw.mock.calls.length).toBeLessThanOrEqual(10);
      reads.mockClear();
      raw.mockClear();
      const firstPage = await readRecommendations(tx, result.access);
      expect(firstPage.members).toHaveLength(50);
      expect(firstPage.next).toBeTruthy();
      expect(firstPage.teamAdvice).toBeNull();
      expect(reads.mock.calls.length + raw.mock.calls.length).toBe(1);
    } finally {
      reads.mockRestore();
      raw.mockRestore();
    }
  });
});

it('keeps actor and organization limits after history deletion', async () => {
  const answer = await answerManager(db, 'owner', query, 'summary');
  expect(answer.narrative).toBeNull();
  await db.transaction(async (tx) =>
    deleteManagerThread(tx, await authorizeReport(tx, 'owner', query), answer.threadId),
  );
  const rows = await db.select().from(orgManagerLimits);
  expect(rows).toHaveLength(2);
  expect(rows.every((row) => row.tokens === 0 && row.cost === 0 && row.calls === 1)).toBe(true);
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    await db
      .update(orgManagerLimits)
      .set({ minute: Math.floor(now / 60000), calls: 20 })
      .where(eq(orgManagerLimits.actorId, 'owner'));
    await expect(answerManager(db, 'owner', query, 'topics')).rejects.toMatchObject({
      code: 'TOO_MANY_REQUESTS',
    });
    await db
      .update(orgManagerLimits)
      .set({ minute: Math.floor(now / 60000), calls: 120 })
      .where(eq(orgManagerLimits.actorId, ''));
    await expect(answerManager(db, 'lead', query, 'trend')).rejects.toMatchObject({
      code: 'TOO_MANY_REQUESTS',
    });
  } finally {
    vi.restoreAllMocks();
  }
});

it('withholds delivery after a grant disappears during platform processing and retains the reservation', async () => {
  const generate = vi.fn(async ({ citation }: { citation: string }) => {
    await db
      .update(organizationTeamAdmins)
      .set({ revokedAt: new Date() })
      .where(eq(organizationTeamAdmins.orgMemberId, 'lead'));
    return { citation, tool: 'summary', narrative: 'period', tokens: 10, microUsd: 2 };
  });
  await expect(
    answerManager(db, 'lead', query, 'summary', undefined, {
      approved: true,
      billing: 'platform',
      ceiling: { tokens: 100, microUsd: 10 },
      generate,
    }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(generate).toHaveBeenCalledOnce();
  const [held] = await db.select().from(orgManagerLimits).where(eq(orgManagerLimits.actorId, ''));
  expect(held).toMatchObject({ tokens: 100, cost: 10 });
  await expect(
    answerManager(db, 'owner', query, 'summary', undefined, {
      approved: true,
      billing: 'platform',
      ceiling: { tokens: 100, microUsd: 100 },
      generate,
    }),
  ).resolves.toMatchObject({ narrative: null });
  expect(generate).toHaveBeenCalledOnce();
});

async function seedIdleCycles() {
  const start = (month: number) => new Date(Date.UTC(2025, month, 1));
  await db
    .update(organizationMembers)
    .set({ joinedAt: start(0) })
    .where(eq(organizationMembers.id, 'a'));
  await db
    .update(organizationTeamMembers)
    .set({ createdAt: start(0) })
    .where(eq(organizationTeamMembers.orgMemberId, 'a'));
  await db
    .update(memberBudgets)
    .set({ ledgerEpoch: 3, currentPeriodStart: start(4), currentPeriodEnd: start(5) })
    .where(eq(memberBudgets.id, 'budget-a'));
  await db.insert(memberBudgetCycles).values(
    [0, 1, 2].map((epoch) => ({
      orgId: 'org',
      orgMemberId: 'a',
      generation: 1,
      budgetId: 'budget-a',
      epoch,
      period: 'monthly',
      startsAt: start(epoch + 1),
      endsAt: start(epoch + 2),
      closedAt: start(epoch + 2),
      funded: 1_000_000,
      spent: 0,
      held: 0,
      refund: 1_000_000,
      prepaid: 0,
      closeReason: 'renewal',
      requestCount: 0,
      revision: epoch,
    })),
  );
}
const assignmentDecision = () =>
  db.transaction(async (tx) => {
    const access = await authorizeReport(tx, 'lead', query);
    return (await readRecommendations(tx, access)).members[0]?.decision;
  });
it('recommends reclaim after three fully refunded, idle cycles under the same assignment', async () => {
  await seedIdleCycles();
  expect(await assignmentDecision()).toBe('reclaim');
  await db
    .update(organizationTeamMembers)
    .set({ createdAt: new Date('2025-02-15T00:00:00Z') })
    .where(eq(organizationTeamMembers.orgMemberId, 'a'));
  expect(await assignmentDecision()).toBe('learning');
});
it('withholds idle-cycle recommendations when closure or scope is uncertain', async () => {
  await seedIdleCycles();
  const [snapshot] = await db
    .select()
    .from(memberBudgetCycles)
    .where(eq(memberBudgetCycles.epoch, 1));
  for (const patch of [
    { refund: 999_999 },
    { held: 1 },
    { spent: 1, refund: 999_999 },
    { requestCount: 1 },
    { generation: 2 },
    { closeReason: 'reclaim' },
    { endsAt: new Date('2025-03-15T00:00:00Z') },
  ]) {
    await db
      .update(memberBudgetCycles)
      .set({ ...snapshot, ...patch })
      .where(eq(memberBudgetCycles.id, snapshot.id));
    expect(await assignmentDecision(), JSON.stringify(patch)).toBe('learning');
  }
});
it('treats orphaned holds and unattributed organization usage as missing evidence', async () => {
  await seedIdleCycles();
  const scope = {
    orgId: 'org',
    orgMemberId: 'a',
    userId: 'a',
    billingSource: 'organization',
    modelId: 'model',
  };
  await db.insert(usageHolds).values({
    ...scope,
    id: 'open',
    budgetId: 'budget-a',
    budgetEpoch: 1,
    mode: 'enforce',
    subjectType: 'budget',
    unit: 'billed',
    operation: 'chat',
    multiplierBp: 10000,
    expiresAt: new Date(),
  });
  expect(await assignmentDecision()).toBe('learning');
  await db.delete(usageHolds).where(eq(usageHolds.id, 'open'));
  await db.insert(usageLogs).values({
    ...scope,
    id: 'orphan',
    createdAt: new Date('2025-03-10T00:00:00Z'),
    costMicroUsd: 5000,
    settlementStatus: 'synchronized',
  });
  expect(await assignmentDecision()).toBe('learning');
});

it('combines idle and settled cycles only for charges in the same team and window', async () => {
  await seedIdleCycles();
  const authorizedAt = new Date('2025-02-10T00:00:00Z');
  await charge('low', 'a', 'blue', { authorizedAt });
  await db
    .update(orgUsageEvents)
    .set({ authorizedAt, completedAt: new Date(authorizedAt.getTime() + 1000) })
    .where(eq(orgUsageEvents.operationId, 'low'));
  await db
    .update(memberBudgetCycles)
    .set({ spent: 200_000, refund: 800_000 })
    .where(eq(memberBudgetCycles.epoch, 0));
  expect(await assignmentDecision()).toBe('reclaim');
  await db.update(usageLogs).set({ teamId: 'green' }).where(eq(usageLogs.id, 'low'));
  expect(await assignmentDecision()).toBe('learning');
  await db
    .update(orgUsageEvents)
    .set({ teamId: 'green' })
    .where(eq(orgUsageEvents.operationId, 'low'));
  expect(await assignmentDecision()).toBe('learning');
});

const turnKey = (id: string) => 'turn-v2:' + createHash('sha256').update(id).digest('hex');
async function seedTeamCycles(toolLoop = false) {
  const start = (month: number) => new Date(Date.UTC(2025, month, 1));
  const roster = ['a', 'b', 'c'];
  await db.update(organizationMembers).set({ joinedAt: start(0) });
  await db.update(organizationTeamMembers).set({ createdAt: start(0) });
  await db.insert(memberBudgets).values(
    ['b', 'c'].map((orgMemberId) => ({
      id: 'budget-' + orgMemberId,
      orgId: 'org',
      orgMemberId,
      period: 'monthly',
      periodAmountMicroUsd: 1000000,
    })),
  );
  await db
    .update(memberBudgets)
    .set({ ledgerEpoch: 3, currentPeriodStart: start(4), currentPeriodEnd: start(5) });
  await db.insert(memberBudgetCycles).values(
    roster.flatMap((orgMemberId) =>
      [0, 1, 2].map((epoch) => ({
        orgId: 'org',
        orgMemberId,
        generation: 1,
        budgetId: 'budget-' + orgMemberId,
        epoch,
        period: 'monthly',
        startsAt: start(epoch + 1),
        endsAt: start(epoch + 2),
        closedAt: start(epoch + 2),
        funded: 1000000,
        spent: 1000000,
        held: 0,
        refund: 0,
        prepaid: 0,
        closeReason: 'renewal',
        requestCount: 1,
        revision: epoch,
      })),
    ),
  );
  const events = roster.flatMap((orgMemberId) =>
    [0, 1, 2].flatMap((budgetEpoch) =>
      (toolLoop && budgetEpoch === 0 && orgMemberId === 'c' ? [0] : [0, 1]).map((n) => {
        const authorizedAt = new Date(start(budgetEpoch + 1).getTime() + 86400000 + n * 1000);
        const id = [orgMemberId, budgetEpoch, n].join('-');
        const scope = {
          orgId: 'org',
          orgMemberId,
          memberGeneration: 1,
          budgetId: 'budget-' + orgMemberId,
          budgetEpoch,
          teamId: 'blue',
          authorizedAt,
          reportingDate: authorizedAt.toISOString().slice(0, 10),
          reportingTimeZoneVersion: 1,
          autoSelected: false,
        };
        const cost = toolLoop && budgetEpoch === 0 && orgMemberId === 'c' ? 1000000 : 500000;
        return {
          id,
          scope,
          cost,
          windowKey: turnKey(toolLoop && budgetEpoch === 0 ? orgMemberId : id),
        };
      }),
    ),
  );
  await db.insert(usageHolds).values(
    events.map(({ id, scope, cost }) => ({
      ...scope,
      id,
      userId: scope.orgMemberId,
      modelId: 'model',
      billingSource: 'organization',
      subjectType: 'budget',
      operation: 'chat',
      unit: 'billed',
      mode: 'enforce',
      multiplierBp: 10000,
      totalTokens: 100000,
      status: 'settled',
      settleReason: 'usage',
      chargedMicroUsd: cost,
      expiresAt: new Date(),
    })),
  );
  await db.insert(usageLogs).values(
    events.map(({ id, scope, cost }) => ({
      ...scope,
      id,
      holdId: id,
      userId: scope.orgMemberId,
      modelId: 'model',
      totalTokens: 100000,
      costMicroUsd: cost,
      billingSource: 'organization',
      settlementStatus: 'synchronized',
    })),
  );
  await db.insert(orgUsageEvents).values(
    events.map(({ id, scope }) => ({
      ...scope,
      operationId: 'hold:' + id,
      holdId: id,
      usageLogId: id,
      mode: 'enforce',
      operation: 'chat',
      outcome: 'usage',
      completedAt: new Date(scope.authorizedAt.getTime() + 100),
    })),
  );
  await db.insert(orgUsageClassifications).values(
    events.map(({ id, windowKey }) => ({
      orgId: 'org',
      operationId: 'hold:' + id,
      source: 'model' as const,
      version: 1,
      windowKey,
      category: 'general',
      complexity: 'low',
      confidenceBp: 9500,
      workRelevance: 'work',
    })),
  );
}

const teamAdvice = (
  options: { teamId?: string; memberId?: string } = { teamId: 'blue' },
  cursor?: string,
) =>
  db.transaction(async (tx) =>
    readRecommendations(
      tx,
      await authorizeReport(tx, 'owner', { orgId: 'org', ...options }),
      cursor,
    ),
  );

it('uses all three closed cycles for team advice and never associates sensitive reasons with individuals', async () => {
  await seedTeamCycles();
  const result = await teamAdvice();
  expect(result).toMatchObject({ teamAdvice: 'reviewGeneral', version: 2 });
  expect(result.members.map((m) => m.decision)).toEqual(['increase', 'increase', 'increase']);
  expect((await teamAdvice({}, 'b')).teamAdvice).toBeNull();
  expect((await teamAdvice({ teamId: 'blue' }, 'b')).teamAdvice).toBe('reviewGeneral');
  expect((await teamAdvice({ teamId: 'blue', memberId: 'a' })).teamAdvice).toBeNull();
  expect((await teamAdvice({ teamId: 'green' })).teamAdvice).toBeNull();
  await db.update(orgUsageClassifications).set({ category: 'learning' });
  expect((await teamAdvice()).teamAdvice).toBeNull();
  await db.update(orgUsageClassifications).set({ category: 'translation' });
  expect((await teamAdvice()).teamAdvice).toBe('optimizeManual');
  await db.update(usageHolds).set({ totalTokens: 100001 });
  await db.update(usageLogs).set({ totalTokens: 100001 });
  expect((await teamAdvice()).teamAdvice).toBeNull();
  await db.update(usageHolds).set({ totalTokens: 100000 });
  await db.update(usageLogs).set({ totalTokens: 100000 });
  await db
    .update(orgUsageClassifications)
    .set({ complexity: 'high' })
    .where(eq(orgUsageClassifications.windowKey, turnKey('b-0-0')));
  expect((await teamAdvice()).teamAdvice).toBeNull();
  await db.update(orgUsageClassifications).set({ complexity: 'low' });
  await db.update(orgUsageEvents).set({ autoSelected: true });
  await db.update(usageHolds).set({ autoSelected: true });
  await db.update(usageLogs).set({ autoSelected: true });
  expect((await teamAdvice()).teamAdvice).toBeNull();
});

it('suppresses a team signal for incomplete, unknown, small or changed cohorts', async () => {
  await seedTeamCycles();
  flags.AICO_ORG_CLASSIFIER_ENABLED = false;
  expect((await teamAdvice()).teamAdvice).toBeNull();
  flags.AICO_ORG_CLASSIFIER_ENABLED = true;
  for (const patch of [
    { category: 'finance_legal' },
    { category: 'unknown' },
    { source: 'assistant' as const },
    { version: 2 },
  ]) {
    await db
      .update(orgUsageClassifications)
      .set(patch)
      .where(eq(orgUsageClassifications.windowKey, turnKey('a-0-0')));
    expect((await teamAdvice()).teamAdvice, JSON.stringify(patch)).toBeNull();
    await db
      .update(orgUsageClassifications)
      .set({ version: 1, category: 'general', source: 'model' });
  }
  await db.insert(usageLogs).values({
    id: 'orphan',
    userId: 'a',
    orgId: 'org',
    orgMemberId: 'a',
    budgetId: 'budget-a',
    budgetEpoch: 1,
    modelId: 'model',
    billingSource: 'organization',
  });
  expect((await teamAdvice()).teamAdvice).toBeNull();
  await db.delete(usageLogs).where(eq(usageLogs.id, 'orphan'));
  await db
    .update(organizationMembers)
    .set({ joinedAt: null })
    .where(eq(organizationMembers.id, 'c'));
  expect((await teamAdvice()).teamAdvice).toBeNull();
  await db
    .update(organizationMembers)
    .set({ joinedAt: new Date('2025-01-01') })
    .where(eq(organizationMembers.id, 'c'));
  expect((await teamAdvice()).teamAdvice).toBe('reviewGeneral');
  await db.update(memberBudgetCycles).set({ held: 1 }).where(eq(memberBudgetCycles.epoch, 2));
  expect((await teamAdvice()).teamAdvice).toBeNull();
  await db.update(memberBudgetCycles).set({ held: 0 });
  await db
    .update(organizationTeamMembers)
    .set({ teamId: 'green' })
    .where(eq(organizationTeamMembers.orgMemberId, 'c'));
  expect((await teamAdvice()).teamAdvice).toBeNull();
});

it('withholds guidance when a team day includes an operation outside the recurring cohort', async () => {
  await seedTeamCycles();
  await db.insert(orgUsageEvents).values({
    orgId: 'org',
    teamId: 'blue',
    orgMemberId: 'lead',
    memberGeneration: 1,
    operationId: 'unresolved',
    budgetId: 'inactive',
    budgetEpoch: 0,
    authorizedAt: new Date('2025-02-02T00:00:00Z'),
    reportingDate: '2025-02-02',
    reportingTimeZoneVersion: 1,
    mode: 'enforce',
    operation: 'chat',
  });
  expect((await teamAdvice()).teamAdvice).toBeNull();
});

it('withholds manager advice when historical labels change during an unrelated reporting period', async () => {
  await seedTeamCycles();
  const generate = vi.fn(async ({ citation }: { citation: string }) => {
    await db.update(orgUsageClassifications).set({ category: 'unknown' });
    return { citation, tool: 'recommendations', narrative: 'review', tokens: 10, microUsd: 2 };
  });
  await expect(
    answerManager(db, 'owner', { ...query, teamId: 'blue' }, 'recommendations', undefined, {
      approved: true,
      billing: 'platform',
      ceiling: { tokens: 100, microUsd: 10 },
      generate,
    }),
  ).rejects.toMatchObject({ code: 'CONFLICT', message: 'REPORT_CHANGED' });
  expect(generate).toHaveBeenCalledOnce();
});

it('counts five settled charges from three source turns as three independent samples', async () => {
  await seedTeamCycles(true);
  const day = { orgId: 'org', teamId: 'blue', from: '2025-02-02', to: '2025-02-02' };
  expect((await teamAdvice()).teamAdvice).toBeNull();
  expect(await report('owner', day)).toMatchObject({
    requests: 5,
    micro: '3000000',
    breakdown: [],
    withheld: 'small',
  });
  for (const member of ['a', 'b']) {
    const id = member + '-0-1';
    await db
      .update(orgUsageClassifications)
      .set({ windowKey: turnKey(id) })
      .where(eq(orgUsageClassifications.operationId, 'hold:' + id));
  }
  expect((await teamAdvice()).teamAdvice).toBe('reviewGeneral');
  expect(await report('owner', day)).toMatchObject({ requests: 5, withheld: null });
  await db
    .update(orgUsageClassifications)
    .set({ windowKey: 'a'.repeat(64) })
    .where(eq(orgUsageClassifications.operationId, 'hold:a-0-1'));
  expect((await teamAdvice()).teamAdvice).toBeNull();
  expect((await report('owner', day)).breakdown).toEqual([]);
});

it('defaults reporting zone for active legacy organizations with null zone columns', async () => {
  await db
    .update(organizations)
    .set({ reportingTimeZone: null, reportingTimeZoneVersion: null })
    .where(eq(organizations.id, 'org'));

  const result = await report('owner', query);
  expect(result).toMatchObject({ zone: 'Asia/Tehran', zoneVersion: 1 });

  const advice = await db.transaction(async (tx) =>
    readRecommendations(tx, await authorizeReport(tx, 'owner', { orgId: 'org' })),
  );
  expect(advice.members).toMatchObject([
    { decision: 'learning', memberId: 'a', period: 'monthly', teamId: 'blue' },
  ]);

  const history = await db.transaction(async (tx) =>
    readManagerHistory(tx, await authorizeReport(tx, 'owner', { orgId: 'org' })),
  );
  expect(history).toEqual([]);
});

it('limits DeepSeek context to the managed team and withholds the reply after revocation', async () => {
  const manager = await import('../managerChat');
  const mock = vi
    .spyOn(manager, 'managedChat')
    .mockImplementation(async (_db, _actor, _org, _chat, context) => {
      const data = context as {
        workspace: { teams: { id: string }[]; members: { id: string }[]; wallet?: number };
      };
      expect(data.workspace.teams.map((team: { id: string }) => team.id)).toEqual(['blue']);
      expect(data.workspace.wallet).toBeUndefined();
      expect(data.workspace.members.map((member: { id: string }) => member.id).sort()).toEqual([
        'a',
        'b',
        'c',
      ]);
      await db.delete(organizationTeamAdmins);
      return 'This must not be returned';
    });
  try {
    const ask = (user: string) =>
      chatWithManager(db, user, query, 'summary', { question: 'What is next?' }, {});
    await expect(ask('outsider')).rejects.toThrow();
    expect(mock).not.toHaveBeenCalled();
    await expect(ask('lead')).rejects.toThrow('ORG_REPORT_FORBIDDEN');
    expect(mock).toHaveBeenCalledOnce();
    expect(await db.select().from(orgManagerThreads)).toHaveLength(0);
  } finally {
    mock.mockRestore();
  }
});

it('keeps cycle spend and grants out of prompts and binds budget revocation to the original grant', async () => {
  await db.insert(orgAssistants).values({
    orgId: 'org',
    creatorId: 'owner',
    creatorGeneration: 1,
    editorId: 'owner',
    editorGeneration: 1,
    name: 'Unassigned assistant',
    category: 'general',
    model: 'test',
    instructions: 'private prompt',
  });
  const manager = await import('../managerChat');
  const { z } = await import('zod');
  const mock = vi.spyOn(manager, 'managedChat').mockResolvedValue(
    JSON.stringify({
      reply: 'Review',
      action: { name: 'revokeMemberBudget', input: { orgMemberId: 'a', grant: 'model-chosen' } },
    }),
  );
  const procedures = {
    revokeMemberBudget: {
      _def: {
        inputs: [
          z.object({ orgId: z.string(), orgMemberId: z.string(), grant: z.string().optional() }),
        ],
      },
    },
  };
  try {
    const result = await chatWithManager(
      db,
      'owner',
      { ...query, teamId: 'blue' },
      'summary',
      { question: 'Reclaim the allowance' },
      procedures,
    );
    const payload = JSON.stringify(mock.mock.calls[0][4]);
    expect(payload).not.toContain('budget-a');
    expect(payload).not.toContain('"spent"');
    expect(payload).not.toContain('"held"');
    expect(payload).not.toContain('green');
    expect(payload).not.toContain('Unassigned assistant');
    expect(result.action?.input.grant).toContain('budget-a');
    expect(result.action?.input.orgId).toBe('org');
    expect(await db.select().from(memberBudgets)).toHaveLength(1);
    mock.mockResolvedValue('A different reply');
    const next = await chatWithManager(
      db,
      'owner',
      query,
      'summary',
      { question: 'What is my balance?' },
      procedures,
    );
    expect(next.reply).toBe('A different reply');
    expect(mock.mock.calls[1][4]).toMatchObject({ workspace: { wallet: 0 } });
    expect(JSON.stringify(mock.mock.calls[1][4])).toContain('Unassigned assistant');
    expect(JSON.stringify(mock.mock.calls[1][4])).not.toContain('private prompt');
  } finally {
    mock.mockRestore();
  }
});

it.each([false, true])(
  'rechecks manager privileges before MiniMax fallback (revoked=%s)',
  async (revoked) => {
    const manager = await import('../managerChat');
    const mock = vi
      .spyOn(manager, 'managedChat')
      .mockImplementationOnce(async () => {
        if (revoked) await db.delete(organizationTeamAdmins);
        throw new manager.ManagerUnavailable();
      })
      .mockResolvedValueOnce('Hello');
    try {
      const result = chatWithManager(db, 'lead', query, 'summary', { question: 'Hello' }, {});
      if (revoked) {
        await expect(result).rejects.toThrow('ORG_REPORT_FORBIDDEN');
        expect(mock).toHaveBeenCalledOnce();
      } else {
        await expect(result).resolves.toMatchObject({ reply: 'Hello', action: null });
        expect(mock).toHaveBeenCalledTimes(2);
        const [primary, fallback] = mock.mock.calls;
        expect(primary[6]).toBe('deepseek-v4.1-flash-1017');
        expect(fallback.slice(1, 4)).toEqual(primary.slice(1, 4));
        // The report timestamp is regenerated on each authorized read.
        expect(fallback[4]).toMatchObject({
          workspace: (primary[4] as { workspace: unknown }).workspace,
        });
        expect(fallback[5]).toEqual(primary[5]);
        expect(fallback[6]).toBe('minimax-m3.1-flash');
        expect(await db.select().from(orgManagerThreads)).toHaveLength(1);
      }
    } finally {
      mock.mockRestore();
    }
  },
);
