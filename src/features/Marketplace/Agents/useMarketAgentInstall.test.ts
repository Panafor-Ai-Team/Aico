import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useMarketAgentInstall } from './useMarketAgentInstall';

const state = vi.hoisted(() => ({
  allowed: true,
  install: vi.fn(),
  localId: undefined as string | undefined,
  signIn: vi.fn(),
}));
vi.mock('@lobehub/ui', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/layout/AuthProvider/MarketAuth', () => ({
  useMarketAuth: () => ({ isAuthenticated: false, signIn: state.signIn }),
}));
vi.mock('@/hooks/usePermission', () => ({ usePermission: () => ({ allowed: state.allowed }) }));
vi.mock('@/store/home', () => ({ useHomeStore: () => state.localId }));
vi.mock('@/store/home/selectors', () => ({ homeAgentListSelectors: {} }));
vi.mock('@/services/installMarketplaceAgents', () => ({ installMarketplaceAgents: state.install }));

describe('Adding a Marketplace assistant', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.allowed = true;
    state.localId = undefined;
    state.install.mockResolvedValue({ installedAgentIds: ['local'] });
  });

  it('requests a private index copy without a community sign-in', async () => {
    const { result, rerender } = renderHook(() =>
      useMarketAgentInstall('writer', 'Writer', 'legacy'),
    );
    await act(async () => {
      expect(await result.current.add()).toBe(true);
    });
    expect(state.signIn).not.toHaveBeenCalled();
    expect(state.install).toHaveBeenCalledWith(['writer'], {
      source: 'legacy',
      visibility: 'private',
    });
    state.localId = 'local';
    rerender();
    expect(result.current.added).toBe(true);
    await result.current.add();
    expect(state.install).toHaveBeenCalledOnce();
  });

  it('enforces create permission even for public templates', async () => {
    state.allowed = false;
    const { result } = renderHook(() => useMarketAgentInstall('writer', 'Writer', 'legacy'));
    expect(await result.current.add()).toBe(false);
    expect(state.install).not.toHaveBeenCalled();
  });

  it('still requires community sign-in to fork a community agent', async () => {
    state.signIn.mockRejectedValueOnce(new Error('cancelled'));
    const { result } = renderHook(() => useMarketAgentInstall('writer', 'Writer', 'new'));
    expect(await result.current.add()).toBe(false);
    expect(state.signIn).toHaveBeenCalledOnce();
    expect(state.install).not.toHaveBeenCalled();
  });
});
