import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import useBusinessMenuItems from './useBusinessMenuItems';

const { mockNavigate } = vi.hoisted(() => ({ mockNavigate: vi.fn() }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/features/Workspace/useWorkspaceAwareNavigate', () => ({
  useWorkspaceAwareNavigate: () => mockNavigate,
}));

describe('useBusinessMenuItems', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
  });

  it('returns no items when signed out', () => {
    const { result } = renderHook(() => useBusinessMenuItems(false));
    expect(result.current).toEqual([]);
  });

  it('exposes wallet and org row-level navigation items when signed in (platform is URL-only)', () => {
    const { result } = renderHook(() => useBusinessMenuItems(true));
    const items = result.current ?? [];
    const findItem = (key: string) =>
      items.find(
        (item) => item && typeof item === 'object' && 'key' in item && item.key === key,
      ) as { key: string; label: unknown; onClick?: () => void } | undefined;

    const walletItem = findItem('aico-wallet');
    const orgItem = findItem('aico-org');

    expect(walletItem?.label).toBe('nav.wallet');
    expect(orgItem?.label).toBe('nav.org');
    expect(findItem('aico-platform')).toBeUndefined();

    walletItem?.onClick?.();
    expect(mockNavigate).toHaveBeenLastCalledWith('/wallet', { escape: true });

    orgItem?.onClick?.();
    expect(mockNavigate).toHaveBeenLastCalledWith('/org', { escape: true });
  });
});
