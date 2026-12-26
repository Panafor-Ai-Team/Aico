import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAicoBillingChatGate } from './useAicoBillingChatGate';

const useAicoBillingSources = vi.fn();

vi.mock('./useAicoBillingSources', () => ({
  useAicoBillingSources: () => useAicoBillingSources(),
}));

describe('useAicoBillingChatGate', () => {
  beforeEach(() => {
    useAicoBillingSources.mockReset();
  });

  it('fail-closed while billing sources are loading', () => {
    useAicoBillingSources.mockReturnValue({
      activeSource: undefined,
      data: undefined,
      isLoading: true,
    });

    const { result } = renderHook(() => useAicoBillingChatGate());
    expect(result.current.blocked).toBe(true);
    expect(result.current.blockReason).toBeNull();
  });

  it('reports loading (not just blocked) while billing sources are loading', () => {
    useAicoBillingSources.mockReturnValue({
      activeSource: undefined,
      data: undefined,
      isLoading: true,
    });

    const { result } = renderHook(() => useAicoBillingChatGate());
    expect(result.current.loading).toBe(true);
  });

  it('is blocked but not loading once the load failed', () => {
    const mutate = vi.fn().mockResolvedValue(undefined);
    useAicoBillingSources.mockReturnValue({
      mutate,
      activeSource: undefined,
      data: undefined,
      error: new Error('boom'),
      isLoading: false,
    });

    const { result } = renderHook(() => useAicoBillingChatGate());
    expect(result.current.blocked).toBe(true);
    expect(result.current.loading).toBe(false);
    expect(result.current.loadFailed).toBe(true);
    result.current.retry?.();
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('fail-closed when active source is not resolved yet', () => {
    useAicoBillingSources.mockReturnValue({
      activeSource: undefined,
      data: { sources: [], trialActive: false, trialAvailable: false },
      isLoading: false,
    });

    const { result } = renderHook(() => useAicoBillingChatGate());
    expect(result.current.blocked).toBe(true);
  });

  it('unblocks Send silently ONLY for Panayar (inbox agent) when panayarSubsidyAvailable is true', async () => {
    const { useAgentStore } = await import('@/store/agent');
    useAgentStore.setState({ builtinAgentIdMap: { inbox: 'agt-panayar-inbox' } });

    const emptyPersonal = {
      hasManagedKey: false,
      isActive: true,
      remainingMicroUsd: '0',
      remainingPi: '0',
      remainingToman: '0',
      remainingUsd: '0.000000',
      source: 'personal' as const,
      usageKnown: true,
    };

    useAicoBillingSources.mockReturnValue({
      activeSource: emptyPersonal,
      data: {
        panayarSubsidyAvailable: true,
        preferredBillingSource: 'personal',
        preferredOrganizationId: null,
        sources: [emptyPersonal],
        trialActive: false,
        trialAvailable: false,
      },
      isLoading: false,
    });

    // Panayar agent -> unblocked silently!
    const panayarGate = renderHook(() => useAicoBillingChatGate('agt-panayar-inbox'));
    expect(panayarGate.result.current.blocked).toBe(false);
    expect(panayarGate.result.current.blockReason).toBeNull();

    // Ordinary non-Panayar agent -> strictly blocked!
    const otherGate = renderHook(() => useAicoBillingChatGate('agt-other-coder'));
    expect(otherGate.result.current.blocked).toBe(true);
    expect(otherGate.result.current.blockReason).toBe('MANAGED_KEY_UNAVAILABLE');
  });
});
