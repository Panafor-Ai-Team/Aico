import { uniqBy } from 'es-toolkit/compat';
import { useCallback, useMemo, useState } from 'react';

import { useDiscoverStore } from '@/store/discover';
import { normalizeSkillListParams } from '@/store/discover/slices/skill/action';
import { skillListQueryKey } from '@/store/discover/slices/skill/projection';
import { type DiscoverSkillItem, type SkillQueryParams, SkillSorts } from '@/types/discover';

// All store tabs stay mounted. Deduplicate reopening the modal to avoid rate limits.
const MARKET_SKILL_LIST_DEDUPING_INTERVAL = 60_000;
const PAGE_SIZE = 20;

type MarketSkillOptions = Pick<SkillQueryParams, 'category' | 'pageSize' | 'sort'> & {
  enabled?: boolean;
};

/** The Skill Store and marketplace share one replica entry per query and page. */
export const useMarketSkillList = (
  keywords?: string,
  {
    category,
    enabled = true,
    pageSize = PAGE_SIZE,
    sort = SkillSorts.InstallCount,
  }: MarketSkillOptions = {},
) => {
  const first = normalizeSkillListParams({ category, pageSize, q: keywords || undefined, sort });
  // A new category, search, sort or UI language starts at page one immediately.
  const firstPageKey = skillListQueryKey(first);
  const [walked, setWalked] = useState({ firstPageKey, page: 1 });
  const page = walked.firstPageKey === firstPageKey ? walked.page : 1;

  const useFetchSkillList = useDiscoverStore((s) => s.useFetchSkillList);
  const { error, isValidating, revalidate } = useFetchSkillList(
    { ...first, page },
    {
      dedupingInterval: MARKET_SKILL_LIST_DEDUPING_INTERVAL,
      enabled,
      revalidateOnFocus: false,
    },
  );

  // Subscribe to just this list's pages. Loading a neighboring category
  // should not rerender every preview on the screen.
  const keys = enabled
    ? Array.from({ length: page }, (_, i) => skillListQueryKey({ ...first, page: i + 1 }))
    : [];
  const pages = useDiscoverStore((s) => keys.map((key) => s.skillListMap[key]));
  const { items, loadedPages, totalPages } = useMemo(() => {
    const rows: DiscoverSkillItem[] = [];
    let loaded = 0;
    let total: number | undefined;
    for (const entry of pages) {
      if (!entry) break;
      rows.push(...entry.items);
      loaded++;
      total = entry.totalPages;
    }
    return {
      items: uniqBy(rows, (item) => item.identifier),
      loadedPages: loaded,
      totalPages: total,
    };
  }, [pages]);

  // A hydrated first page may be stale or empty; "no skills" is only shown once
  // the server has answered it in this session.
  const isConfirmed = useDiscoverStore(
    (s) => s.skillListReplica.entries[firstPageKey]?.source === 'server',
  );

  const isLoading = enabled && loadedPages < page && !error;

  const loadMore = useCallback(() => {
    // Don't let the scroll observer walk into the next page while the current
    // one is still failing — that turns a rate limit into a silent retry loop.
    if (!enabled || error || isLoading) return;
    if (totalPages === undefined || loadedPages < totalPages) {
      setWalked({ firstPageKey, page: loadedPages + 1 });
    }
  }, [enabled, error, firstPageKey, isLoading, loadedPages, totalPages]);

  const retry = useCallback(() => {
    void revalidate();
  }, [revalidate]);

  return { error, isConfirmed, isLoading, isValidating, items, loadMore, page, retry, totalPages };
};
