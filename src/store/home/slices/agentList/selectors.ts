import { isPersianBrandingLocale } from '@lobechat/business-const';
import { INBOX_SESSION_ID } from '@lobechat/const';

import { type SidebarAgentItem, type SidebarGroup } from '@/database/repositories/home';
import { localizeAgentProfile } from '@/helpers/localizeAgentProfile';
import { type HomeStore } from '@/store/home/store';

import { AGENT_LIST_KEY } from './projection';

// Replica arrays are immutable. Keep selector results stable across unrelated store updates.
const createViews = (description?: string) => ({
  description,
  groups: new WeakMap<SidebarGroup[], SidebarGroup[]>(),
  items: new WeakMap<SidebarAgentItem[], SidebarAgentItem[]>(),
});
// The French chat bundle can arrive after the language switch.
const views = new Map<string, ReturnType<typeof createViews>>();
const viewsFor = ({ agentProfileLocale, inboxDescription }: HomeStore) => {
  const key = agentProfileLocale ?? '';
  let cache = views.get(key);
  if (!cache || cache.description !== inboxDescription) {
    cache = createViews(inboxDescription);
    views.set(key, cache);
  }
  return cache;
};

const displayItems = (items: SidebarAgentItem[], s: HomeStore) => {
  const cache = viewsFor(s).items;
  const cached = cache.get(items);
  if (cached) return cached;

  const view =
    !isPersianBrandingLocale(s.agentProfileLocale) &&
    !items.some((item) => item.slug === INBOX_SESSION_ID)
      ? items
      : items.map((item) =>
          item.type === 'agent'
            ? localizeAgentProfile(item, s.agentProfileLocale, {
                inboxDescription: s.inboxDescription,
              })
            : item,
        );
  cache.set(items, view);
  return view;
};

const displayGroups = (groups: SidebarGroup[], s: HomeStore) => {
  const cache = viewsFor(s).groups;
  const cached = cache.get(groups);
  if (cached) return cached;

  const view = groups.map((group) => ({ ...group, items: displayItems(group.items, s) }));
  cache.set(groups, view);
  return view;
};

/**
 * Get all pinned agents
 */
const pinnedAgents = (s: HomeStore): SidebarAgentItem[] => displayItems(s.pinnedAgents, s);

/**
 * Ids of the Agents / chat groups recommended to every workspace member, in
 * the owners'/admins' order. Empty in personal mode.
 */
const EMPTY_IDS: string[] = [];
const recommendedAgentIds = (s: HomeStore): string[] => s.recommendedAgentIds ?? EMPTY_IDS;

/**
 * Get all agent groups (folders)
 */
const agentGroups = (s: HomeStore): SidebarGroup[] => displayGroups(s.agentGroups, s);

/**
 * Get private agent groups (folders) owned by the current user.
 * Empty array in personal mode.
 */
const privateAgentGroups = (s: HomeStore): SidebarGroup[] => displayGroups(s.privateAgentGroups, s);

/**
 * Get pinned private agents owned by the current user.
 * Empty array in personal mode.
 */
const privatePinnedAgents = (s: HomeStore): SidebarAgentItem[] =>
  displayItems(s.privatePinnedAgents, s);

/**
 * Get all ungrouped agents
 */
const ungroupedAgents = (s: HomeStore): SidebarAgentItem[] => displayItems(s.ungroupedAgents, s);

/**
 * Get ungrouped private agents owned by the current user.
 * Empty array in personal mode.
 */
const privateUngroupedAgents = (s: HomeStore): SidebarAgentItem[] =>
  displayItems(s.privateUngroupedAgents, s);

/**
 * Whether the current user has any private content in this workspace.
 */
const hasPrivateAgents = (s: HomeStore): boolean =>
  s.privateAgentGroups.length > 0 ||
  s.privatePinnedAgents.length > 0 ||
  s.privateUngroupedAgents.length > 0;

/**
 * Limit ungrouped agents for sidebar display based on page size
 */
const ungroupedAgentsLimited =
  (pageSize: number) =>
  (s: HomeStore): SidebarAgentItem[] =>
    ungroupedAgents(s).slice(0, pageSize);

/**
 * Limit private ungrouped agents for the Private sidebar bucket
 */
const privateUngroupedAgentsLimited =
  (pageSize: number) =>
  (s: HomeStore): SidebarAgentItem[] =>
    privateUngroupedAgents(s).slice(0, pageSize);

/**
 * Get ungrouped agents count
 */
const ungroupedAgentsCount = (s: HomeStore): number => s.ungroupedAgents.length;

/**
 * Get private ungrouped agents count
 */
const privateUngroupedAgentsCount = (s: HomeStore): number => s.privateUngroupedAgents.length;

/**
 * Check if agent list is initialized
 */
const isAgentListInit = (s: HomeStore): boolean => s.isAgentListInit;

/** The server confirmed the list in this session (not only the persisted copy). */
const isAgentListConfirmed = (s: HomeStore): boolean =>
  s.isAgentListInit && s.agentListReplica.entries[AGENT_LIST_KEY]?.source === 'server';

/**
 * Get all agents (pinned + grouped + ungrouped + private)
 */
const allAgents = (s: HomeStore): SidebarAgentItem[] => {
  const groupedAgents = agentGroups(s).flatMap((g) => g.items);
  const privateGroupedAgents = privateAgentGroups(s).flatMap((g) => g.items);
  return [
    ...pinnedAgents(s),
    ...groupedAgents,
    ...ungroupedAgents(s),
    ...privatePinnedAgents(s),
    ...privateGroupedAgents,
    ...privateUngroupedAgents(s),
  ];
};

/**
 * Whether the loaded list carries Lobe AI (the inbox). It can be missing from a
 * list cached before the server started returning it, or one fetched before
 * the inbox row was first created.
 */
const hasInboxAgent = (s: HomeStore): boolean =>
  allAgents(s).some((item) => item.slug === INBOX_SESSION_ID);

/**
 * Agents every workspace member can see: the sidebar list without the
 * current user's private bucket.
 */
const sharedAgents = (s: HomeStore): SidebarAgentItem[] => [
  ...pinnedAgents(s),
  ...agentGroups(s).flatMap((g) => g.items),
  ...ungroupedAgents(s),
];

// Include localized labels and inbox titles that still have the old name on the server.
const searchResults =
  (results: SidebarAgentItem[] | undefined, keyword: string) => (s: HomeStore) => {
    if (!results || !keyword) return results;
    const persian = isPersianBrandingLocale(s.agentProfileLocale);
    const query = keyword.toLowerCase();

    const rows = [...displayItems(results, s)];
    const seen = new Set(rows.map((item) => item.id));
    for (const item of allAgents(s)) {
      if (item.type !== 'agent' || seen.has(item.id)) continue;
      if (!persian && item.slug !== INBOX_SESSION_ID) continue;
      if (
        [item.name, item.title, item.description].some((text) =>
          text?.toLowerCase().includes(query),
        )
      ) {
        rows.push(item);
        seen.add(item.id);
      }
    }
    return rows;
  };

/**
 * Get agent by id
 */
const getAgentById =
  (id: string) =>
  (s: HomeStore): SidebarAgentItem | undefined => {
    return allAgents(s).find((a) => a.id === id);
  };

/**
 * Check if there are any custom agents (non-empty list)
 */
const hasCustomAgents = (s: HomeStore): boolean => {
  return allAgents(s).length > 0;
};

/**
 * Get total agent count
 */
const agentCount = (s: HomeStore): number => {
  return allAgents(s).length;
};

export const homeAgentListSelectors = {
  agentCount,
  agentGroups,
  allAgents,
  getAgentById,
  hasCustomAgents,
  hasInboxAgent,
  hasPrivateAgents,
  isAgentListConfirmed,
  isAgentListInit,
  pinnedAgents,
  privateAgentGroups,
  privatePinnedAgents,
  privateUngroupedAgents,
  privateUngroupedAgentsCount,
  privateUngroupedAgentsLimited,
  recommendedAgentIds,
  searchResults,
  sharedAgents,
  ungroupedAgents,
  ungroupedAgentsCount,
  ungroupedAgentsLimited,
};
