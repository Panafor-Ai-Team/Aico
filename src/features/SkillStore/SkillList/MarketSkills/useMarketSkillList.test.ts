/** @vitest-environment happy-dom */
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type PropsWithChildren } from 'react';
import { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { discoverService } from '@/services/discover';
import { SkillSorts } from '@/types/discover';

import { useMarketSkillList } from './useMarketSkillList';

vi.mock('@/libs/swr', async () => ({ useClientDataSWR: (await import('swr')).default }));
vi.mock('@/services/discover', () => ({ discoverService: { getSkillList: vi.fn() } }));
const ui = vi.hoisted(() => ({ locale: 'en-US' }));
vi.mock('@/store/global/helpers', () => ({
  globalHelpers: { getCurrentLanguage: () => ui.locale },
}));

const response = (identifier: string, page = 1, totalPages = 1) => ({
  currentPage: page,
  items: [{ identifier }],
  pageSize: 20,
  totalCount: totalPages,
  totalPages,
});
const wrapper = () => {
  const cache = new Map();
  return ({ children }: PropsWithChildren) =>
    createElement(
      SWRConfig,
      {
        value: { provider: () => cache, shouldRetryOnError: false },
      },
      children,
    );
};

describe('useMarketSkillList', () => {
  beforeEach(() => {
    ui.locale = 'en-US';
    vi.mocked(discoverService.getSkillList).mockReset();
  });

  it('restores cached results when returning to a previous term and clearing search', async () => {
    vi.mocked(discoverService.getSkillList).mockImplementation(
      async (params) => response(params?.q || 'all') as any,
    );
    const { result, rerender } = renderHook(({ q }) => useMarketSkillList(q), {
      initialProps: { q: '' },
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.items[0]?.identifier).toBe('all'));
    for (const q of ['meeting', 'weekly', 'meeting', '']) {
      rerender({ q });
      await waitFor(() => expect(result.current.items[0]?.identifier).toBe(q || 'all'));
    }
    expect(discoverService.getSkillList).toHaveBeenCalledTimes(3);
  });

  it('loads past 100 skills with fixed-size pages and restarts when the category changes', async () => {
    const list = vi.mocked(discoverService.getSkillList).mockImplementation(async (params) => {
      const { category, page = 1, pageSize = 20 } = params ?? {};
      const totalCount = 104;
      return {
        currentPage: page,
        items: Array.from(
          { length: Math.min(pageSize, totalCount - (page - 1) * pageSize) },
          (_, i) => ({ identifier: [category, (page - 1) * pageSize + i].join('-') }),
        ),
        pageSize,
        totalCount,
        totalPages: Math.ceil(totalCount / pageSize),
      } as any;
    });
    const { result, rerender } = renderHook(
      (category) => useMarketSkillList(undefined, { category, pageSize: 40 }),
      { initialProps: 'devops-cloud', wrapper: wrapper() },
    );
    await waitFor(() => expect(result.current.items).toHaveLength(40));
    for (const count of [80, 104]) {
      act(() => result.current.loadMore());
      await waitFor(() => expect(result.current.items).toHaveLength(count));
    }
    expect(list.mock.calls.map(([args]) => [args?.category, args?.page, args?.pageSize])).toEqual([
      ['devops-cloud', 1, 40],
      ['devops-cloud', 2, 40],
      ['devops-cloud', 3, 40],
    ]);
    expect(result.current.items.at(-1)?.identifier).toBe('devops-cloud-103');
    rerender('productivity-tasks');
    await waitFor(() => expect(result.current.items[0]?.identifier).toBe('productivity-tasks-0'));
    expect(result.current.page).toBe(1);
    expect(result.current.items).toHaveLength(40);
  });

  it('skips disabled previews and requests relevance for marketplace searches', async () => {
    const getList = vi
      .mocked(discoverService.getSkillList)
      .mockResolvedValue(response('match') as any);
    const { result, rerender } = renderHook(
      (enabled) => useMarketSkillList('notes', { enabled, sort: SkillSorts.Relevance }),
      { initialProps: false, wrapper: wrapper() },
    );
    expect(result.current.isLoading).toBe(false);
    expect(getList).not.toHaveBeenCalled();
    rerender(true);
    await waitFor(() => expect(result.current.items[0]?.identifier).toBe('match'));
    expect(getList).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'notes', sort: SkillSorts.Relevance }),
    );
  });

  it('starts a new search on page one without carrying over accumulated pages', async () => {
    vi.mocked(discoverService.getSkillList).mockImplementation(
      async (params) => response(`${params?.q}-${params?.page}`, params?.page, 2) as any,
    );
    const { result, rerender } = renderHook(({ q }) => useMarketSkillList(q), {
      initialProps: { q: 'meeting' },
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    rerender({ q: 'weekly' });
    await waitFor(() =>
      expect(result.current.items.map((item) => item.identifier)).toEqual(['weekly-1']),
    );
    expect(result.current.page).toBe(1);
  });

  it('starts again from the first page when the UI language changes', async () => {
    vi.mocked(discoverService.getSkillList).mockImplementation(
      async (params) => response(`${ui.locale}-${params?.page}`, params?.page, 2) as any,
    );
    const { result, rerender } = renderHook(() => useMarketSkillList('meeting'), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.items).toHaveLength(2));

    ui.locale = 'zh-CN';
    rerender();
    await waitFor(() =>
      expect(result.current.items.map((item) => item.identifier)).toEqual(['zh-CN-1']),
    );
    expect(result.current.page).toBe(1);
  });

  it('keeps loaded items after a next-page failure and recovers through retry', async () => {
    let fail = true;
    vi.mocked(discoverService.getSkillList).mockImplementation(async (params) => {
      if (params?.page === 2 && fail) throw new Error('rate limited');
      return response(`item-${params?.page}`, params?.page, 2) as any;
    });
    const { result } = renderHook(() => useMarketSkillList('meeting'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(result.current.items.map((item) => item.identifier)).toEqual(['item-1']);
    act(() => result.current.loadMore());
    expect(result.current.page).toBe(2);
    fail = false;
    act(() => result.current.retry());
    await waitFor(() =>
      expect(result.current.items.map((item) => item.identifier)).toEqual(['item-1', 'item-2']),
    );
  });

  it('ignores a previous search that finishes after the current search', async () => {
    let finishPrevious!: (value: any) => void;
    vi.mocked(discoverService.getSkillList).mockImplementation(async (params) =>
      params?.q === 'meeting'
        ? new Promise((resolve) => {
            finishPrevious = resolve;
          })
        : (response('weekly') as any),
    );
    const { result, rerender } = renderHook(({ q }) => useMarketSkillList(q), {
      initialProps: { q: 'meeting' },
      wrapper: wrapper(),
    });
    await waitFor(() => expect(finishPrevious).toBeDefined());
    act(() => result.current.loadMore());
    expect(result.current.page).toBe(1);
    rerender({ q: 'weekly' });
    await waitFor(() => expect(result.current.items[0]?.identifier).toBe('weekly'));
    await act(async () => finishPrevious(response('meeting')));
    expect(result.current.items[0]?.identifier).toBe('weekly');
  });
});
