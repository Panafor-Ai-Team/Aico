import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { resourceService } from '@/services/resource';
import { initialState } from '@/store/file/initialState';
import { useFileStore } from '@/store/file/store';
import type { ResourceItem } from '@/types/resource';

const mocks = vi.hoisted(() => ({
  deleteResources: vi.fn(),
  getResource: vi.fn(),
  moveResource: vi.fn(),
  queryResources: vi.fn(),
  updateResource: vi.fn(),
}));

vi.mock('@/services/resource', () => ({
  resourceService: {
    deleteResources: mocks.deleteResources,
    getResource: mocks.getResource,
    moveResource: mocks.moveResource,
    queryResources: mocks.queryResources,
    updateResource: mocks.updateResource,
  },
}));

const item = (id: string, overrides: Partial<ResourceItem> = {}): ResourceItem => ({
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  fileType: 'text/plain',
  id,
  name: id,
  parentId: null,
  size: 1,
  sourceType: 'file',
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  url: `files/${id}.txt`,
  ...overrides,
});

describe('resource list sync', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.resetAllMocks();
    useFileStore.setState(initialState);
  });

  it('renames an item that is not in the loaded list (search result) on the server', async () => {
    const found = item('found-1');
    useFileStore.setState({
      resourceList: [found],
      resourceMap: new Map(),
      queryParams: { parentId: null },
    });
    mocks.updateResource.mockResolvedValue(item('found-1', { name: 'New' }));

    await useFileStore.getState().updateResource('found-1', { name: 'New' });

    expect(mocks.updateResource).toHaveBeenCalledWith('found-1', { name: 'New' });
    expect(useFileStore.getState().resourceList[0]?.name).toBe('New');
  });

  it('moves an item that is not in the loaded list on the server', async () => {
    const found = item('found-1');
    mocks.getResource.mockResolvedValue(found);
    mocks.moveResource.mockResolvedValue({ ...found, parentId: 'folder-x' });

    await useFileStore.getState().moveResource('found-1', 'folder-x');

    expect(mocks.getResource).toHaveBeenCalledWith('found-1');
    expect(mocks.moveResource).toHaveBeenCalledWith('found-1', 'folder-x', found);
  });

  it('lowers offset and total after a delete so the next page does not skip rows', async () => {
    const rows = [item('a'), item('b'), item('c')];
    useFileStore.setState({
      offset: 3,
      queryParams: { parentId: null },
      resourceList: rows,
      resourceMap: new Map(rows.map((row) => [row.id, row])),
      total: 10,
    });
    mocks.deleteResources.mockResolvedValue(undefined);

    await useFileStore.getState().deleteResources(['a', 'b']);

    expect(useFileStore.getState()).toMatchObject({ offset: 1, total: 8 });
    expect(useFileStore.getState().resourceList.map((row) => row.id)).toEqual(['c']);
    expect([...useFileStore.getState().resourceMap.keys()]).toEqual(['c']);
  });

  it('drops a load-more page that lands after the folder changed', async () => {
    const late =
      Promise.withResolvers<Awaited<ReturnType<typeof resourceService.queryResources>>>();
    mocks.queryResources.mockImplementation(({ parentId, offset }) => {
      if (parentId === 'folder-b')
        return Promise.resolve({ hasMore: false, items: [item('b1')], total: 1 });
      if (offset) return late.promise;
      return Promise.resolve({ hasMore: true, items: [item('a1')], total: 2 });
    });
    const hook = renderHook(
      (parentId: string) => useFileStore.getState().useFetchResources({ limit: 1, parentId }),
      { initialProps: 'folder-a' },
    );
    await waitFor(() => expect(useFileStore.getState().resourceList[0]?.id).toBe('a1'));
    let next!: Promise<void>;
    act(() => {
      next = useFileStore.getState().loadMoreResources();
    });
    await waitFor(() =>
      expect(mocks.queryResources).toHaveBeenCalledWith(
        expect.objectContaining({ offset: 1, parentId: 'folder-a' }),
      ),
    );
    hook.rerender('folder-b');
    await waitFor(() => expect(useFileStore.getState().resourceList[0]?.id).toBe('b1'));
    await act(async () => {
      late.resolve({ hasMore: false, items: [item('a2')], total: 2 });
      await next;
    });
    expect(useFileStore.getState().resourceList.map((row) => row.id)).toEqual(['b1']);
    expect(useFileStore.getState().isLoadingMore).toBe(false);
  });

  it('keeps loading while the server says more rows exist, even after a short page', async () => {
    mocks.queryResources.mockResolvedValue({ hasMore: true, items: [item('x')], total: 100 });
    renderHook(() => useFileStore.getState().useFetchResources({ parentId: 'short' }));
    await waitFor(() => expect(useFileStore.getState().resourceList[0]?.id).toBe('x'));
    await act(async () => {
      await useFileStore.getState().loadMoreResources();
    });
    expect(mocks.queryResources).toHaveBeenCalledWith(
      expect.objectContaining({ offset: 50, parentId: 'short' }),
    );
    expect(useFileStore.getState().hasMore).toBe(true);
  });
});
