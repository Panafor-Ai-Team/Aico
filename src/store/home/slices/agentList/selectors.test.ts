import { legacyStarterAgents, starterAgents } from '@lobechat/builtin-agents/starters';
import { describe, expect, it } from 'vitest';

import { type HomeStore } from '@/store/home/store';

import { homeAgentListSelectors } from './selectors';

const createState = (overrides: Partial<HomeStore>): HomeStore =>
  ({
    agentGroups: [],
    pinnedAgents: [],
    privateAgentGroups: [],
    privatePinnedAgents: [],
    privateUngroupedAgents: [],
    ungroupedAgents: [],
    ...overrides,
  }) as HomeStore;

// Fixed timestamp: two `new Date()` calls can land on different milliseconds,
// making `toEqual([agent('a1')])` flaky when re-invoked in the assertion.
const FIXED_UPDATED_AT = new Date('2026-01-01T00:00:00.000Z');

const agent = (id: string) => ({
  id,
  pinned: true,
  title: id,
  type: 'agent' as const,
  updatedAt: FIXED_UPDATED_AT,
});

describe('homeAgentListSelectors - private pinned', () => {
  it('privatePinnedAgents returns the private pinned bucket', () => {
    const state = createState({ privatePinnedAgents: [agent('a1')] });
    expect(homeAgentListSelectors.privatePinnedAgents(state)).toEqual([agent('a1')]);
  });

  it('hasPrivateAgents is true when the only private item is pinned', () => {
    const state = createState({ privatePinnedAgents: [agent('a1')] });
    expect(homeAgentListSelectors.hasPrivateAgents(state)).toBe(true);
  });

  it('allAgents includes private pinned items', () => {
    const state = createState({ privatePinnedAgents: [agent('a1')] });
    expect(homeAgentListSelectors.allAgents(state).map((a) => a.id)).toContain('a1');
  });
});

describe('homeAgentListSelectors.hasInboxAgent', () => {
  it('finds Lobe AI in any bucket', () => {
    const inbox = { ...agent('inbox-agent'), slug: 'inbox' };

    expect(
      homeAgentListSelectors.hasInboxAgent(createState({ ungroupedAgents: [agent('a')] })),
    ).toBe(false);
    expect(homeAgentListSelectors.hasInboxAgent(createState({ pinnedAgents: [inbox] }))).toBe(true);
    expect(
      homeAgentListSelectors.hasInboxAgent(
        createState({ agentGroups: [{ id: 'g', items: [inbox], name: 'g' } as any] }),
      ),
    ).toBe(true);
  });
});

describe('Persian agent list', () => {
  it('translates every installed profile, then restores the same cached rows in English', () => {
    const rows = starterAgents.map(({ avatar, description, title }) => ({
      ...agent(title),
      avatar,
      description,
    }));
    const state = createState({ agentProfileLocale: 'fa-IR', ungroupedAgents: rows });
    const localized = homeAgentListSelectors.ungroupedAgents(state);
    expect(localized.map((row) => row.title)).toEqual([
      'دستیار نویسندگی',
      'مترجم',
      'معلم خصوصی',
      'خلاصه‌ساز',
      'برنامه‌ریز روزانه',
      'ایده‌پرداز',
      'دستیار تصمیم‌گیری',
    ]);
    for (const row of localized) {
      expect(row.title).toMatch(/^\p{Script=Arabic}/u);
      expect(row.description).toMatch(/^\p{Script=Arabic}/u);
      expect(homeAgentListSelectors.getAgentById(row.id)(state)).toEqual(row);
    }
    expect(homeAgentListSelectors.ungroupedAgents(state)).toBe(localized);
    const english = homeAgentListSelectors.ungroupedAgents({
      ...state,
      agentProfileLocale: 'en-US',
    });
    expect(english).toBe(rows);
    expect(english.map((item) => item.title)).toEqual(starterAgents.map((item) => item.title));
  });

  it('identifies the right default when two generations share the same portrait', () => {
    const { avatar, title, description } = starterAgents[0];
    const state = createState({
      agentProfileLocale: 'fa-IR',
      pinnedAgents: [
        { ...agent('a'), avatar, title, description: 'Keep my text' },
        { ...agent('b'), avatar: 'my-picture', title, description },
        { ...agent('c'), avatar, title: 'My writer', description },
      ],
    });
    expect(homeAgentListSelectors.pinnedAgents(state)).toMatchObject([
      { title: 'دستیار نویسندگی', description: 'Keep my text' },
      { title: 'دستیار نویسندگی', description: expect.stringMatching(/^برای/) },
      { title: 'My writer', description: expect.stringMatching(/^برای/) },
    ]);
  });

  it('finds a grouped inbox by Persian name even when the server searched English', () => {
    const inbox = { ...agent('inbox'), slug: 'inbox', title: 'Pana AI' };
    const state = createState({
      agentProfileLocale: 'fa-IR',
      agentGroups: [{ id: 'folder', items: [inbox], name: 'Folder', sort: null }],
    });
    for (const hits of [[], [inbox]]) {
      expect(homeAgentListSelectors.searchResults(hits, 'پانایار')(state)).toMatchObject([
        { title: 'پانایار', description: expect.stringMatching(/^برای تنظیمات/) },
      ]);
    }
  });

  it('refreshes old inbox labels across language changes without renaming other agents', () => {
    const inbox = { ...agent('inbox'), slug: 'inbox', title: 'Pana AI' };
    const rows = [inbox, { ...agent('other'), title: 'Pana AI' }];
    const state = createState({ agentProfileLocale: 'en-US', ungroupedAgents: rows });
    const list = homeAgentListSelectors.ungroupedAgents;
    const english = list(state);
    expect(english.map((item) => item.title)).toEqual(['Pana Help', 'Pana AI']);
    expect(list({ ...state, agentProfileLocale: 'fa-IR' })[0].title).toBe('پانایار');
    expect(list(state)).toBe(english);
    expect(inbox.title).toBe('Pana AI');
  });

  it('finds the visible English inbox name even when the server has the old title', () => {
    const inbox = { ...agent('inbox'), slug: 'inbox', title: 'Pana AI' };
    const state = createState({ agentProfileLocale: 'en-US', pinnedAgents: [inbox] });
    for (const hits of [[], [inbox]]) {
      expect(homeAgentListSelectors.searchResults(hits, 'pana help')(state)).toMatchObject([
        { id: 'inbox', title: 'Pana Help' },
      ]);
    }
  });

  it('keeps a personal name even when it matches an old inbox title', () => {
    const inbox = { ...agent('inbox'), name: 'Pana AI', slug: 'inbox', title: 'Finance' };
    const state = createState({ agentProfileLocale: 'fa-IR', pinnedAgents: [inbox] });
    expect(homeAgentListSelectors.pinnedAgents(state)[0]).toMatchObject(inbox);
  });

  it('keeps personal edits and unrelated agents with the same role', () => {
    const { avatar, description, title } = legacyStarterAgents.find(
      (item) => item.title === 'Code Reviewer',
    )!;
    const custom = { ...agent('custom'), title, description: 'Our team' };
    const state = createState({
      agentProfileLocale: 'fa',
      pinnedAgents: [
        { ...agent('1'), avatar, description, name: 'Ada', title: 'My reviewer' },
        { ...agent('2'), avatar, description: 'My description', title },
        custom,
      ],
    });
    expect(homeAgentListSelectors.pinnedAgents(state)).toMatchObject([
      { description: expect.stringMatching(/^کد/), name: 'Ada', title: 'My reviewer' },
      { description: 'My description', title: 'بازبین کد' },
      custom,
    ]);
  });
});
