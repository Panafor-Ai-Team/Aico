// @vitest-environment node
import { getTestDB } from '@lobechat/database/test-utils';
import { expect, it, vi } from 'vitest';

import { homeRouter } from '../../home';
import { cleanupTestUser, createTestContext, createTestUser } from './setup';

const db = await getTestDB();
vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: vi.fn(() => db) }));

it('returns all seven profiles on the first personal sidebar load and reuses them on refresh', async () => {
  const userId = await createTestUser(db);
  try {
    const caller = homeRouter.createCaller({ ...createTestContext(userId), serverDB: db });
    const first = await caller.getSidebarAgentList({ includeInbox: true });
    expect(first.ungrouped).toHaveLength(7);
    const next = await caller.getSidebarAgentList({ includeInbox: true });
    expect(next.ungrouped.map((item) => item.id).sort()).toEqual(
      first.ungrouped.map((item) => item.id).sort(),
    );
  } finally {
    await cleanupTestUser(db, userId);
  }
});
