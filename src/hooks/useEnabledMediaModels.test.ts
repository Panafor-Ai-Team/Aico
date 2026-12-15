import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useEnabledMediaModels } from './useEnabledMediaModels';

const state = vi.hoisted(() => ({
  activeContext: null as { organizationId?: string; source: 'organization' | 'personal' } | null,
  catalog: undefined as Array<{ enabled?: boolean; id: string; type?: string }> | undefined,
  failed: true,
  storeModels: [{ children: [{ id: 'demo' }], id: 'cheapvibecode', name: 'CVC' }] as any[],
}));
vi.mock('@/features/AicoBilling/store', () => ({ useAicoBillingStore: () => null }));
vi.mock('@/features/AicoBilling/useAicoBillingSources', () => ({
  useAicoBillingSources: () => ({
    activeContext: state.activeContext,
    loadFailed: state.failed,
  }),
}));
vi.mock('@/hooks/useEnabledChatModels', () => ({ ORG_MODEL_ACCESS_REFRESH_INTERVAL: 30000 }));
vi.mock('@/store/aiInfra', () => ({
  aiProviderSelectors: {},
  useAiInfraStore: () => state.storeModels,
}));
vi.mock('@/store/user', () => ({ useUserStore: () => true }));
vi.mock('@/store/user/slices/auth/selectors', () => ({ authSelectors: {} }));
vi.mock('@/libs/swr', () => ({
  useClientDataSWR: (key: unknown) => {
    if (key === 'aico-provider-status') return { data: { managed: true }, isLoading: false };
    if (Array.isArray(key) && key[0] === 'aico-managed-model-catalog') {
      return { data: state.catalog, isLoading: false };
    }
    return { data: undefined, isLoading: false };
  },
}));
vi.mock('@/libs/trpc/client', () => ({ lambdaClient: {} }));
vi.mock('@/services/aiModel', () => ({ aiModelService: {} }));

it.each(['image', 'video'] as const)(
  'stops waiting after a wallet failure but does not expose %s models until retry resolves',
  (type) => {
    state.activeContext = null;
    state.catalog = undefined;
    state.failed = true;
    const { result, rerender } = renderHook(() => useEnabledMediaModels(type));
    expect(result.current).toMatchObject({ isLoading: false, list: [] });
    state.failed = false;
    rerender();
    expect(result.current).toMatchObject({ isLoading: true, list: [] });
  },
);

it.each(['image', 'video'] as const)(
  'drops removed and platform-disabled %s models in personal mode once live catalog loads',
  (type) => {
    state.activeContext = { source: 'personal' };
    state.failed = false;
    state.storeModels = [
      {
        children: [{ id: 'kept-media' }, { id: 'removed-media' }, { id: 'disabled-media' }],
        id: 'cheapvibecode',
        name: 'CVC',
      },
    ];
    state.catalog = [
      { enabled: true, id: 'kept-media', type },
      { enabled: false, id: 'disabled-media', type },
    ];

    const { result } = renderHook(() => useEnabledMediaModels(type));

    expect(result.current.list).toHaveLength(1);
    expect(result.current.list[0].children.map((m) => m.id)).toEqual(['kept-media']);
  },
);
