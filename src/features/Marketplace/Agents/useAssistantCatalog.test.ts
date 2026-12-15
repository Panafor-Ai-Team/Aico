import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useCommunityAvailable } from '../useCommunityAvailable';
import { useAssistantCatalog } from './useAssistantCatalog';

const state = vi.hoisted(() => ({
  fetchAgentList: vi.fn(),
  marketUrl: undefined as string | undefined,
  query: {} as Record<string, string>,
  trusted: false,
}));

vi.mock('@/hooks/useFetchAgentList', () => ({ useFetchAgentList: state.fetchAgentList }));
vi.mock('@/hooks/useQuery', () => ({ useQuery: () => state.query }));
vi.mock('@/layout/AuthProvider/MarketAuth/baseUrl', () => ({
  getMarketBaseUrl: () => state.marketUrl,
}));
vi.mock('@/store/serverConfig', () => ({ useServerConfigStore: () => state.trusted }));
vi.mock('@/store/serverConfig/selectors', () => ({ serverConfigSelectors: {} }));

describe('Assistant catalog and community invitation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.trusted = false;
    state.marketUrl = undefined;
    state.query = {};
  });

  it('hides the invitation and opens the public index without community tabs', () => {
    expect(renderHook(useCommunityAvailable).result.current).toBe(false);
    expect(renderHook(useAssistantCatalog).result.current).toMatchObject({
      communityAvailable: false,
      query: { source: 'legacy', tab: 'public' },
    });
  });

  it('keeps search, category and pagination when opening an old curated URL', () => {
    state.query = {
      category: 'programming',
      group: 'marketing',
      page: '2',
      q: 'آزمون',
      source: 'new',
      tab: 'verified',
    };
    const { query } = renderHook(useAssistantCatalog).result.current;
    expect(query).toMatchObject({
      category: 'programming',
      page: '2',
      q: 'آزمون',
      source: 'legacy',
      tab: 'public',
    });
    expect(query.group).toBeUndefined();
  });

  it('subscribes to installed copies when opened directly without the home sidebar', () => {
    renderHook(useAssistantCatalog);
    expect(state.fetchAgentList).toHaveBeenCalled();
  });

  it.each(['trusted', 'external'])('retains curated tabs for a configured %s Market', (type) => {
    if (type === 'trusted') state.trusted = true;
    else state.marketUrl = 'https://market.example.com';
    state.query = { group: 'marketing', tab: 'verified', source: 'new' };
    expect(renderHook(useCommunityAvailable).result.current).toBe(true);
    expect(renderHook(useAssistantCatalog).result.current.query).toEqual(state.query);
  });
});
