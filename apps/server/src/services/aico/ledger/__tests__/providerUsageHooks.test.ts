// @vitest-environment node
import { getTestDB } from '@lobechat/database/test-utils';
import type { ChatStreamPayload } from '@lobechat/model-runtime';
import { AsyncTaskStatus, AsyncTaskType } from '@lobechat/types';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { cleanupAicoTables, seedUsers } from '@/database/models/__tests__/aico.phase2.helpers';
import { OrganizationModel } from '@/database/models/organization';
import { asyncTasks } from '@/database/schemas';
import {
  memberBudgets,
  orgUsageEvents,
  usageHolds,
  usageLogs,
} from '@/database/schemas/aicoOrganization';

import { reconcileVideoOutcomes } from '../../org/videoOutcomes';
import { createProviderUsageHooks } from '../providerUsageHooks';

const db = await getTestDB();
const userId = 'provider-user';
beforeEach(async () => {
  await cleanupAicoTables(db);
  await seedUsers(db, [{ id: userId, email: 'test@example.com' }]);
});
afterEach(async () => cleanupAicoTables(db));
it('only logs the organization attempt, with no fake charge, personal links or duplicate completion', async () => {
  const model = new OrganizationModel(db);
  const { id: orgId } = await model.createOrganization({ name: 'Org', ownerUserId: userId });
  const [member] = await model.listMembers(orgId);
  const [budget] = await db
    .insert(memberBudgets)
    .values({ orgId, orgMemberId: member.id, periodAmountMicroUsd: 100 })
    .returning();
  const base = { apiKey: '', userId };
  expect(
    createProviderUsageHooks(db, { ...base, billing: { source: 'personal' } }),
  ).toBeUndefined();
  const [task] = await db
    .insert(asyncTasks)
    .values({ type: AsyncTaskType.VideoGeneration, userId, status: AsyncTaskStatus.Processing })
    .returning();
  const hooks = createProviderUsageHooks(
    db,
    {
      ...base,
      billing: { source: 'organization', organizationId: orgId },
      budgetId: budget.id,
      orgMemberId: member.id,
      orgId,
    },
    task.id,
  )!;
  const payload = {
    messages: [{ role: 'user', content: 'sensitive content' }],
    model: 'test',
  } as ChatStreamPayload;
  await hooks.beforeChat!(payload);
  const context = { payload };
  await hooks.onChatError!({} as never, context);
  await hooks.onChatError!({} as never, context);
  const events = await db.select().from(orgUsageEvents);
  expect(events).toMatchObject([
    {
      orgId,
      mode: 'off',
      budgetId: budget.id,
      budgetEpoch: 0,
      outcome: 'failed',
      usageLogId: null,
      holdId: null,
    },
  ]);
  expect(JSON.stringify(events)).not.toContain('sensitive content');
  const video = { model: 'test', params: { prompt: 'private' } } as Parameters<
    NonNullable<typeof hooks.beforeCreateVideo>
  >[0];
  await hooks.beforeCreateVideo!(video);
  await hooks.onMediaResponse!(video, 'submitted');
  const submission = (await db.select().from(orgUsageEvents)).find((e) => e.operation === 'video');
  expect(submission).toMatchObject({ completedAt: null, outcome: 'submitted' });
  expect(JSON.stringify(submission)).not.toContain('private');
  await reconcileVideoOutcomes(db);
  await db
    .update(asyncTasks)
    .set({ status: AsyncTaskStatus.Success })
    .where(eq(asyncTasks.id, task.id));
  await reconcileVideoOutcomes(db);
  await db
    .update(asyncTasks)
    .set({ status: AsyncTaskStatus.Error })
    .where(eq(asyncTasks.id, task.id));
  await reconcileVideoOutcomes(db);
  expect(
    (
      await db
        .select()
        .from(orgUsageEvents)
        .where(eq(orgUsageEvents.operationId, 'video:' + task.id))
    )[0],
  ).toMatchObject({ outcome: 'completed', orgId, completedAt: expect.any(Date), usageLogId: null });
  expect(await db.select().from(usageHolds)).toEqual([]);
  expect(await db.select().from(usageLogs)).toEqual([]);
  expect(await db.select().from(memberBudgets)).toEqual([budget]);
});
