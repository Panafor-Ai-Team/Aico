// @vitest-environment node
import { readFile } from 'node:fs/promises';

import { legacyStarterAgents, starterAgents } from '@lobechat/builtin-agents/starters';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../../core/getTestDB';
import { AgentModel } from '../../../models/agent';
import { agents, files, knowledgeBases, topics, users, workspaces } from '../../../schemas';
import { getNewAgentPlugins } from '../../../utils/agentConfig';
import { HomeRepository } from '../index';

const db = await getTestDB();
const owner = 'starter-owner';
const other = 'starter-other';
const home = new HomeRepository(db, owner);
const portraits = new Map([
  ['Decision Helper', '/avatars/database-engineer.png'],
  ['Writing Assistant', '/avatars/frontend-engineer.png'],
  ['Translator', '/avatars/api-developer.png'],
  ['Personal Tutor', '/avatars/pair-programmer.png'],
  ['Daily Planner', '/avatars/software-architect.png'],
  ['Idea Generator', '/avatars/market-researcher.png'],
  ['Summarizer', '/avatars/code-reviewer.png'],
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
    expect(user.preference).toMatchObject({
      starterAgentsInstalled: true,
      starterAgentsVersion: 2,
      telemetry: false,
    });
  });

  it('upgrades original copies once in place, retaining topics, pins and unrelated preferences', async () => {
    await db
      .update(users)
      .set({ preference: { starterAgentsInstalled: true, telemetry: false } })
      .where(eq(users.id, owner));
    const originals = await new AgentModel(db, owner).batchCreate(legacyStarterAgents);
    const first = originals[0];
    await db.insert(topics).values({ agentId: first.id, userId: owner, title: 'Previous chat' });
    await db.update(agents).set({ pinned: true }).where(eq(agents.id, first.id));
    await Promise.all([home.ensureStarterAgents(), home.ensureStarterAgents()]);
    const installed = await db.select().from(agents).where(eq(agents.userId, owner));
    expect(installed).toHaveLength(7);
    for (const profile of starterAgents) {
      const original = originals.find((row) => row.avatar === profile.avatar)!;
      expect(installed.find((row) => row.id === original.id)).toMatchObject({
        ...profile,
        slug: original.slug,
      });
    }
    expect(installed.find((row) => row.id === first.id)?.pinned).toBe(true);
    expect(await db.select().from(topics).where(eq(topics.agentId, first.id))).toHaveLength(1);
    expect(
      (await db.query.users.findFirst({ where: eq(users.id, owner) }))?.preference,
    ).toMatchObject({ starterAgentsVersion: 2, starterAgentsInstalled: true, telemetry: false });
  });

  it('keeps a specialist when only its settings were customized', async () => {
    await db
      .update(users)
      .set({ preference: { starterAgentsInstalled: true } })
      .where(eq(users.id, owner));
    const rows = await new AgentModel(db, owner).batchCreate(legacyStarterAgents);
    await db.update(agents).set({ model: 'personal-model' }).where(eq(agents.id, rows[0].id));
    await db.update(agents).set({ plugins: [] }).where(eq(agents.id, rows[1].id));
    await db
      .update(agents)
      .set({ tags: ['Work'] })
      .where(eq(agents.id, rows[2].id));
    await db.update(agents).set({ backgroundColor: '#abc' }).where(eq(agents.id, rows[3].id));
    await db
      .update(agents)
      .set({ params: { temperature: 0.4 } })
      .where(eq(agents.id, rows[4].id));
    await db.update(agents).set({ provider: 'custom' }).where(eq(agents.id, rows[5].id));
    await db.update(agents).set({ plugins: null }).where(eq(agents.id, rows[6].id));
    const read = () => db.select().from(agents).where(eq(agents.userId, owner)).orderBy(agents.id);
    const before = await read();
    await home.ensureStarterAgents();
    expect(await read()).toEqual(before);
  });

  it('keeps specialists with personal files or knowledge bases, even when disabled', async () => {
    await db
      .update(users)
      .set({ preference: { starterAgentsInstalled: true } })
      .where(eq(users.id, owner));
    const model = new AgentModel(db, owner);
    const [withKb, withFile, plain] = await model.batchCreate(legacyStarterAgents);
    await db.insert(knowledgeBases).values({ id: 'kb-starter', userId: owner, name: 'Schema' });
    await db.insert(files).values({
      id: 'file-starter',
      userId: owner,
      name: 'brief.pdf',
      url: '/brief.pdf',
      size: 42,
      fileType: 'application/pdf',
    });
    await model.createAgentKnowledgeBase(withKb.id, 'kb-starter');
    await model.createAgentFiles(withFile.id, ['file-starter'], false);
    await home.ensureStarterAgents();
    const read = (id: string) => db.query.agents.findFirst({ where: eq(agents.id, id) });
    expect(await read(withKb.id)).toEqual(withKb);
    expect(await read(withFile.id)).toEqual(withFile);
    expect((await read(plain.id))?.title).toBe('Translator');
  });

  it('does not touch workspace agents or Pana Help when upgrading the same owner', async () => {
    const workspaceId = 'starter-team';
    await db
      .insert(workspaces)
      .values({ id: workspaceId, slug: workspaceId, name: 'Team', primaryOwnerId: owner });
    await db
      .update(users)
      .set({ preference: { starterAgentsInstalled: true } })
      .where(eq(users.id, owner));
    const plugins = getNewAgentPlugins({});
    await db.insert(agents).values([
      { ...legacyStarterAgents[0], plugins, userId: owner, workspaceId },
      { ...legacyStarterAgents[1], plugins, userId: owner, slug: 'inbox' },
      { ...legacyStarterAgents[2], plugins, userId: owner, openingMessage: 'Keep this greeting' },
      { ...legacyStarterAgents[3], plugins, userId: owner, openingQuestions: ['Ready?'] },
      { ...legacyStarterAgents[4], plugins, userId: owner, virtual: true },
    ]);
    const read = () => db.select().from(agents).where(eq(agents.userId, owner)).orderBy(agents.id);
    const before = await read();
    await home.ensureStarterAgents();
    expect(await read()).toEqual(before);
  });

  it('leaves edited, deleted, trashed and other users’ old profiles alone', async () => {
    await db.update(users).set({ preference: { starterAgentsInstalled: true } });
    const rows = await new AgentModel(db, owner).batchCreate(legacyStarterAgents);
    await new AgentModel(db, other).batchCreate([legacyStarterAgents[0]]);
    await db.update(agents).set({ name: 'My agent' }).where(eq(agents.id, rows[0].id));
    await db.update(agents).set({ title: 'Edited' }).where(eq(agents.id, rows[1].id));
    await db.update(agents).set({ description: 'Edited' }).where(eq(agents.id, rows[2].id));
    await db.update(agents).set({ systemRole: 'Edited' }).where(eq(agents.id, rows[3].id));
    await db.update(agents).set({ avatar: 'custom' }).where(eq(agents.id, rows[4].id));
    await db
      .update(agents)
      .set({ isDeleted: true, deletedAt: new Date() })
      .where(eq(agents.id, rows[5].id));
    await db.delete(agents).where(eq(agents.id, rows[6].id));
    const read = () => db.select().from(agents).orderBy(agents.id);
    const before = await read();
    await home.ensureStarterAgents();
    await home.ensureStarterAgents();
    expect(await read()).toEqual(before);
    expect(
      (await db.query.users.findFirst({ where: eq(users.id, owner) }))?.preference,
    ).toMatchObject({ starterAgentsVersion: 2 });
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
