// @vitest-environment node
import { readFile } from 'node:fs/promises';

import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../../core/getTestDB';
import { agents, users } from '../../../schemas';
import { HomeRepository } from '../index';

const db = await getTestDB();
const owner = 'starter-owner';
const other = 'starter-other';
const home = new HomeRepository(db, owner);
const portraits = new Map([
  ['Database Optimizer', '/avatars/database-engineer.png'],
  ['Frontend Developer', '/avatars/frontend-engineer.png'],
  ['API Platform Engineer', '/avatars/api-developer.png'],
  ['Senior Developer', '/avatars/pair-programmer.png'],
  ['Software Architect', '/avatars/software-architect.png'],
  ['Trend Researcher', '/avatars/market-researcher.png'],
  ['Code Reviewer', '/avatars/code-reviewer.png'],
]);

beforeEach(async () => {
  await db.insert(users).values([
    { id: owner, preference: { telemetry: false } },
    { id: other, preference: null },
  ]);
});

afterEach(async () => {
  await db.delete(users);
});

describe('personal starter agents', () => {
  it('creates seven usable profiles with separate titles and square portraits on concurrent first loads', async () => {
    await Promise.all([home.ensureStarterAgents(), home.ensureStarterAgents()]);
    const { ungrouped } = await home.getSidebarAgentList();
    expect(ungrouped.map(({ title }) => title).sort()).toEqual([...portraits.keys()].sort());
    const rows = await db.select().from(agents).where(eq(agents.userId, owner));
    expect(new Set(rows.map(({ systemRole }) => systemRole)).size).toBe(7);
    for (const { title, avatar, systemRole } of rows) {
      expect(systemRole?.trim()).toBeTruthy();
      expect(avatar).toBe(portraits.get(title ?? ''));
      const image = await readFile(new URL(`../../../../../../public${avatar}`, import.meta.url));
      expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([512, 512]);
    }
    const [user] = await db.select().from(users).where(eq(users.id, owner));
    expect(user.preference).toMatchObject({ telemetry: false });
  });

  it('keeps existing agents, edits and permanent removals across later loads', async () => {
    await db.insert(agents).values({ title: 'My assistant', userId: owner });
    await home.ensureStarterAgents();
    const [first, second] = (await home.getSidebarAgentList()).ungrouped.filter(
      ({ title }) => title !== 'My assistant',
    );
    await db.update(agents).set({ title: 'Edited' }).where(eq(agents.id, first.id));
    await db.delete(agents).where(eq(agents.id, second.id));
    await home.ensureStarterAgents();
    const list = (await home.getSidebarAgentList()).ungrouped;
    expect(list).toHaveLength(7);
    expect(list.map(({ title }) => title)).toEqual(
      expect.arrayContaining(['My assistant', 'Edited']),
    );
  });

  it('leaves team workspaces alone and creates independent copies for each user', async () => {
    await new HomeRepository(db, owner, 'team').ensureStarterAgents();
    expect(await db.select().from(agents)).toEqual([]);
    await home.ensureStarterAgents();
    const otherHome = new HomeRepository(db, other);
    expect((await otherHome.getSidebarAgentList()).ungrouped).toEqual([]);
    await otherHome.ensureStarterAgents();
    const list = (await otherHome.getSidebarAgentList()).ungrouped;
    expect(list).toHaveLength(7);
    expect(list.every(({ userId }) => userId === other)).toBe(true);
  });
});
