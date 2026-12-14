import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useEnabledMediaModels } from './useEnabledMediaModels';

const state = vi.hoisted(() => ({ failed: true }));
vi.mock('@/features/AicoBilling/store', () => ({ useAicoBillingStore: () => null }));
vi.mock('@/features/AicoBilling/useAicoBillingSources', () => ({
  useAicoBillingSources: () => ({ activeContext: null, loadFailed: state.failed }),
}));
vi.mock('@/hooks/useEnabledChatModels', () => ({ ORG_MODEL_ACCESS_REFRESH_INTERVAL: 30000 }));
vi.mock('@/store/aiInfra', () => ({
  aiProviderSelectors: {},
  useAiInfraStore: () => [{ id: 'cheapvibecode', children: [{ id: 'demo' }] }],
}));
vi.mock('@/store/user', () => ({ useUserStore: () => true }));
vi.mock('@/store/user/slices/auth/selectors', () => ({ authSelectors: {} }));
vi.mock('@/libs/swr', () => ({
  useClientDataSWR: (key: unknown) => ({
    data: key === 'aico-provider-status' ? { managed: true } : undefined,
    isLoading: false,
  }),
}));
vi.mock('@/libs/trpc/client', () => ({ lambdaClient: {} }));
vi.mock('@/services/aiModel', () => ({ aiModelService: {} }));

it.each(['image', 'video'] as const)(
  'stops waiting after a wallet failure but does not expose %s models until retry resolves',
  (type) => {
    state.failed = true;
    const { result, rerender } = renderHook(() => useEnabledMediaModels(type));
    expect(result.current).toMatchObject({ isLoading: false, list: [] });
    state.failed = false;
    rerender();
    expect(result.current).toMatchObject({ isLoading: true, list: [] });
  },
);
