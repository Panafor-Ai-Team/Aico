import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useAiInfraStore = vi.fn();
const useAicoBillingStore = vi.fn();
const useClientDataSWR = vi.fn();
const getAiProviderModelList = vi.fn();

vi.mock('@/store/aiInfra', () => ({
  useAiInfraStore: (selector: any) => useAiInfraStore(selector),
}));

vi.mock('@/features/AicoBilling/store', () => ({
  useAicoBillingStore: (selector: any) => useAicoBillingStore(selector),
}));

vi.mock('@/libs/swr', () => ({
  useClientDataSWR: (...args: any[]) => useClientDataSWR(...args),
}));

vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: {
    aicoBilling: { getManagedProviderStatus: { query: vi.fn() } },
    organization: { getMyAllowedModels: { query: vi.fn() } },
  },
}));

vi.mock('@/services/aiModel', () => ({
  aiModelService: {
    getAiProviderModelList: (...args: unknown[]) => getAiProviderModelList(...args),
  },
}));

describe('useEnabledChatModels', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    useAicoBillingStore.mockImplementation((selector: any) =>
      selector({ context: { source: 'personal' } }),
    );
    useAiInfraStore.mockImplementation((selector: any) =>
      selector({
        enabledChatModelList: [
          {
            children: [
              { id: 'openrouter/auto', displayName: 'Auto' },
              { id: 'openai/gpt-4o-mini' },
            ],
            id: 'openrouter',
            name: 'OpenRouter',
            source: 'builtin',
          },
          {
            children: [{ id: 'glm-5.3-flash' }],
            id: 'cheapvibecode',
            name: 'CVC',
            source: 'builtin',
          },
          { children: [{ id: 'gemini-flash' }], id: 'google', name: 'Google', source: 'builtin' },
          { children: [{ id: 'gpt-4o' }], id: 'openai', name: 'OpenAI', source: 'builtin' },
        ],
      }),
    );
  });

  it('keeps only CVC chat models even with old cached OpenRouter rows when managed mode is on', async () => {
    useClientDataSWR.mockImplementation((key: unknown) => {
      if (key === 'aico-provider-status') return { data: { managed: true } };
      return { data: undefined };
    });

    const { useEnabledChatModels } = await import('./useEnabledChatModels');
    const { result } = renderHook(() => useEnabledChatModels());

    expect(result.current.map((p) => p.id)).toEqual(['cheapvibecode']);
    expect(result.current[0]?.name).toBe('PanaChat');
    expect(result.current[0]?.children.map((m) => m.id)).toEqual(['glm-5.3-flash']);
  });

  it('keeps BYOK providers when managed mode is off', async () => {
    useClientDataSWR.mockImplementation((key: unknown) => {
      if (key === 'aico-provider-status') return { data: { managed: false } };
      return { data: undefined };
    });

    const { useEnabledChatModels } = await import('./useEnabledChatModels');
    const { result } = renderHook(() => useEnabledChatModels());

    expect(result.current.map((p) => p.id)).toEqual(['cheapvibecode', 'google', 'openai']);
  });

  it('on org wallet shows team allow-list models without personal enable', async () => {
    useAicoBillingStore.mockImplementation((selector: any) =>
      selector({ context: { organizationId: 'org-1', source: 'organization' } }),
    );
    // Personal enabled list does NOT include the team-granted model.
    useAiInfraStore.mockImplementation((selector: any) =>
      selector({
        enabledChatModelList: [
          {
            children: [{ id: 'openrouter/auto', displayName: 'Auto' }],
            id: 'openrouter',
            name: 'OpenRouter',
            source: 'builtin',
          },
        ],
      }),
    );

    useClientDataSWR.mockImplementation((key: unknown) => {
      if (key === 'aico-provider-status') return { data: { managed: true } };
      if (Array.isArray(key) && key[0] === 'aico-my-allowed-models') {
        return { data: { modelIds: ['glm-5.3-flash'] } };
      }
      if (Array.isArray(key) && key[0] === 'aico-managed-model-catalog') {
        return {
          data: [
            {
              abilities: { functionCall: true },
              displayName: 'GPT-4o mini',
              enabled: true,
              id: 'glm-5.3-flash',
              type: 'chat',
            },
            {
              abilities: {},
              displayName: 'Other',
              enabled: true,
              id: 'gpt-5.6-luna',
              type: 'chat',
            },
          ],
        };
      }
      return { data: undefined };
    });

    const { useEnabledChatModels } = await import('./useEnabledChatModels');
    const { result } = renderHook(() => useEnabledChatModels());

    expect(result.current).toHaveLength(1);
    expect(result.current[0].id).toBe('cheapvibecode');
    expect(result.current[0].children.map((m) => m.id)).toEqual(['glm-5.3-flash']);
  });

  it('on org wallet hides team-granted models the platform admin disabled', async () => {
    useAicoBillingStore.mockImplementation((selector: any) =>
      selector({ context: { organizationId: 'org-1', source: 'organization' } }),
    );
    useAiInfraStore.mockImplementation((selector: any) =>
      selector({
        enabledChatModelList: [
          {
            children: [{ id: 'openrouter/auto', displayName: 'Auto' }],
            id: 'openrouter',
            name: 'OpenRouter',
            source: 'builtin',
          },
        ],
      }),
    );

    useClientDataSWR.mockImplementation((key: unknown) => {
      if (key === 'aico-provider-status') return { data: { managed: true } };
      if (Array.isArray(key) && key[0] === 'aico-my-allowed-models') {
        return { data: { modelIds: ['glm-5.3-flash', 'gpt-5.6-luna'] } };
      }
      if (Array.isArray(key) && key[0] === 'aico-managed-model-catalog') {
        return {
          data: [
            {
              abilities: { functionCall: true },
              displayName: 'GPT-4o mini',
              enabled: false,
              id: 'glm-5.3-flash',
              type: 'chat',
            },
            {
              abilities: {},
              displayName: 'Other',
              enabled: true,
              id: 'gpt-5.6-luna',
              type: 'chat',
            },
          ],
        };
      }
      return { data: undefined };
    });

    const { useEnabledChatModels } = await import('./useEnabledChatModels');
    const { result } = renderHook(() => useEnabledChatModels());

    expect(result.current).toHaveLength(1);
    expect(result.current[0].children.map((m) => m.id)).toEqual(['gpt-5.6-luna']);
  });

  it('on org wallet drops stale Auto aliases even with a legacy grant', async () => {
    useAicoBillingStore.mockImplementation((selector: any) =>
      selector({ context: { organizationId: 'org-1', source: 'organization' } }),
    );
    useAiInfraStore.mockImplementation((selector: any) => selector({ enabledChatModelList: [] }));

    useClientDataSWR.mockImplementation((key: unknown) => {
      if (key === 'aico-provider-status') return { data: { managed: true } };
      if (Array.isArray(key) && key[0] === 'aico-my-allowed-models') {
        return { data: { modelIds: ['glm-5.3-flash', 'aico/auto', 'openrouter/auto'] } };
      }
      if (Array.isArray(key) && key[0] === 'aico-managed-model-catalog') {
        return {
          data: [
            { abilities: {}, enabled: false, id: 'openrouter/auto', type: 'chat' },
            { abilities: {}, enabled: true, id: 'aico/auto', type: 'chat' },
            {
              abilities: {},
              displayName: 'GPT-4o mini',
              id: 'glm-5.3-flash',
              type: 'chat',
            },
          ],
        };
      }
      return { data: undefined };
    });

    const { useEnabledChatModels } = await import('./useEnabledChatModels');
    const { result } = renderHook(() => useEnabledChatModels());

    expect(result.current[0].children.map((m) => m.id)).toEqual(['glm-5.3-flash']);
  });

  describe('org access freshness', () => {
    it('polls the allow-list and catalog so revocations land without a focus change', async () => {
      useAicoBillingStore.mockImplementation((selector: any) =>
        selector({ context: { organizationId: 'org-1', source: 'organization' } }),
      );
      useClientDataSWR.mockImplementation((key: unknown) => {
        if (key === 'aico-provider-status') return { data: { managed: true } };
        return { data: undefined };
      });

      const { ORG_MODEL_ACCESS_REFRESH_INTERVAL, useEnabledChatModels } =
        await import('./useEnabledChatModels');
      renderHook(() => useEnabledChatModels());

      const configs = Object.fromEntries(
        useClientDataSWR.mock.calls
          .filter(([key]) => Array.isArray(key))
          .map(([key, _fetcher, config]) => [(key as string[])[0], config]),
      );
      expect(configs['aico-my-allowed-models']).toMatchObject({
        refreshInterval: ORG_MODEL_ACCESS_REFRESH_INTERVAL,
      });
      expect(configs['aico-managed-model-catalog']).toMatchObject({
        refreshInterval: ORG_MODEL_ACCESS_REFRESH_INTERVAL,
      });
      expect(ORG_MODEL_ACCESS_REFRESH_INTERVAL).toBeGreaterThan(0);
    });

    it('refreshes personal Panaken order, new cards and stale pricing without restoring disabled models', async () => {
      const pricing = { creditsPerUsd: 20_000_000, units: [] };
      useAiInfraStore.mockImplementation((selector: any) =>
        selector({
          enabledChatModelList: [
            {
              children: [{ id: 'opus', displayName: 'Stale', pricing: { units: [] } }],
              id: 'cheapvibecode',
              name: 'PanaChat',
              source: 'builtin',
            },
          ],
        }),
      );
      useClientDataSWR.mockImplementation((key: unknown) => {
        if (key === 'aico-provider-status') return { data: { managed: true } };
        if (Array.isArray(key) && key[0] === 'aico-managed-model-catalog')
          return {
            data: [
              { company: 'Anthropic', enabled: true, id: 'sonnet' },
              { company: 'Anthropic', displayName: 'Opus', enabled: true, id: 'opus', pricing },
              { company: 'NVIDIA', enabled: false, id: 'disabled' },
            ],
          };
        return { data: undefined };
      });
      const { useEnabledChatModels } = await import('./useEnabledChatModels');
      const { result } = renderHook(() => useEnabledChatModels());
      expect(result.current[0].children.map((m) => m.id)).toEqual(['sonnet', 'opus']);
      expect(result.current[0].children[1]).toMatchObject({ displayName: 'Opus', pricing });
    });

    it('drops removed or platform-disabled models in personal mode once the live catalog loads', async () => {
      useAiInfraStore.mockImplementation((selector: any) =>
        selector({
          enabledChatModelList: [
            {
              children: [
                { id: 'glm-5.3-flash' },
                { id: 'removed-model' },
                { id: 'disabled-by-admin' },
              ],
              id: 'cheapvibecode',
              name: 'CVC',
              source: 'builtin',
            },
          ],
        }),
      );
      useClientDataSWR.mockImplementation((key: unknown) => {
        if (key === 'aico-provider-status') return { data: { managed: true } };
        if (Array.isArray(key) && key[0] === 'aico-managed-model-catalog') {
          return {
            data: [
              { enabled: true, id: 'glm-5.3-flash', type: 'chat' },
              { enabled: false, id: 'disabled-by-admin', type: 'chat' },
            ],
          };
        }
        return { data: undefined };
      });

      const { useEnabledChatModels } = await import('./useEnabledChatModels');
      const { result } = renderHook(() => useEnabledChatModels());

      expect(result.current).toHaveLength(1);
      expect(result.current[0].children.map((m) => m.id)).toEqual(['glm-5.3-flash']);
    });

    it('does not poll org access in personal mode, but polls the managed catalog for removals', async () => {
      useClientDataSWR.mockImplementation((key: unknown) => {
        if (key === 'aico-provider-status') return { data: { managed: true } };
        return { data: undefined };
      });

      const { ORG_MODEL_ACCESS_REFRESH_INTERVAL, useEnabledChatModels } =
        await import('./useEnabledChatModels');
      renderHook(() => useEnabledChatModels());

      const allowedKeys = useClientDataSWR.mock.calls.filter(
        ([key]) => Array.isArray(key) && key[0] === 'aico-my-allowed-models',
      );
      expect(allowedKeys).toHaveLength(0);
      const catalogConfig = useClientDataSWR.mock.calls.find(
        (args) => Array.isArray(args[0]) && args[0][0] === 'aico-managed-model-catalog',
      )?.[2];
      expect(catalogConfig?.refreshInterval).toBe(ORG_MODEL_ACCESS_REFRESH_INTERVAL);
    });
  });

  it('starts fetching the managed catalog on mount, even before billing resolves', async () => {
    useAicoBillingStore.mockImplementation((selector: any) => selector({ context: null }));
    useClientDataSWR.mockImplementation(
      (key: unknown, fetcher?: (...args: unknown[]) => unknown) => {
        if (key === 'aico-provider-status') return { data: { managed: true } };
        if (Array.isArray(key) && key[0] === 'aico-managed-model-catalog') {
          fetcher?.();
          return { data: undefined };
        }
        return { data: undefined };
      },
    );

    const { useEnabledChatModelsState } = await import('./useEnabledChatModels');
    renderHook(() => useEnabledChatModelsState());

    expect(getAiProviderModelList).toHaveBeenCalledTimes(1);
  });

  describe('isPending', () => {
    it('is pending while the org allow-list and catalog load', async () => {
      useAicoBillingStore.mockImplementation((selector: any) =>
        selector({ context: { organizationId: 'org-1', source: 'organization' } }),
      );
      useClientDataSWR.mockImplementation((key: unknown) => {
        if (key === 'aico-provider-status') return { data: { managed: true } };
        return { data: undefined, isLoading: true };
      });

      const { useEnabledChatModelsState } = await import('./useEnabledChatModels');
      const { result } = renderHook(() => useEnabledChatModelsState());

      expect(result.current.isPending).toBe(true);
    });

    it('is pending before the billing context resolves', async () => {
      useAicoBillingStore.mockImplementation((selector: any) => selector({ context: null }));
      useClientDataSWR.mockImplementation(() => ({ data: { managed: true } }));

      const { useEnabledChatModelsState } = await import('./useEnabledChatModels');
      const { result } = renderHook(() => useEnabledChatModelsState());

      expect(result.current.isPending).toBe(true);
    });

    it('settles once personal context and managed status are known', async () => {
      useClientDataSWR.mockImplementation(() => ({ data: { managed: true } }));

      const { useEnabledChatModelsState } = await import('./useEnabledChatModels');
      const { result } = renderHook(() => useEnabledChatModelsState());

      expect(result.current.isPending).toBe(false);
    });

    it('settles when the org allow-list request fails, so the warning can still show', async () => {
      useAicoBillingStore.mockImplementation((selector: any) =>
        selector({ context: { organizationId: 'org-1', source: 'organization' } }),
      );
      useClientDataSWR.mockImplementation((key: unknown) => {
        if (key === 'aico-provider-status') return { data: { managed: true } };
        return { data: undefined, error: new Error('boom'), isLoading: false };
      });

      const { useEnabledChatModelsState } = await import('./useEnabledChatModels');
      const { result } = renderHook(() => useEnabledChatModelsState());

      expect(result.current.isPending).toBe(false);
    });
  });

  describe('isDataConfirmed', () => {
    it('is unconfirmed while org data never loaded (first-load error reads degraded, not revoked)', async () => {
      useAicoBillingStore.mockImplementation((selector: any) =>
        selector({ context: { organizationId: 'org-1', source: 'organization' } }),
      );
      useClientDataSWR.mockImplementation((key: unknown) => {
        if (key === 'aico-provider-status') return { data: { managed: true } };
        return { data: undefined, error: new Error('boom'), isLoading: false };
      });

      const { useEnabledChatModelsState } = await import('./useEnabledChatModels');
      const { result } = renderHook(() => useEnabledChatModelsState());

      expect(result.current.isDataConfirmed).toBe(false);
    });

    it('is confirmed once the org allow-list and catalog arrive', async () => {
      useAicoBillingStore.mockImplementation((selector: any) =>
        selector({ context: { organizationId: 'org-1', source: 'organization' } }),
      );
      useClientDataSWR.mockImplementation((key: unknown) => {
        if (key === 'aico-provider-status') return { data: { managed: true } };
        if (Array.isArray(key) && key[0] === 'aico-my-allowed-models') {
          return { data: { modelIds: [] }, isLoading: false };
        }
        if (Array.isArray(key) && key[0] === 'aico-managed-model-catalog') {
          return { data: [], isLoading: false };
        }
        return { data: undefined };
      });

      const { useEnabledChatModelsState } = await import('./useEnabledChatModels');
      const { result } = renderHook(() => useEnabledChatModelsState());

      // Legitimately empty responses are defined values, not missing data.
      expect(result.current.isDataConfirmed).toBe(true);
    });

    it('is confirmed in personal mode without org data', async () => {
      useClientDataSWR.mockImplementation(() => ({ data: { managed: true } }));

      const { useEnabledChatModelsState } = await import('./useEnabledChatModels');
      const { result } = renderHook(() => useEnabledChatModelsState());

      expect(result.current.isDataConfirmed).toBe(true);
    });
  });

  describe('findChatModelInList', () => {
    const list = [
      {
        children: [
          { abilities: { functionCall: true }, id: 'openrouter/auto' },
          { abilities: {}, id: 'chat-only' },
        ],
        id: 'cheapvibecode',
        name: 'Panachat',
        source: 'builtin',
      },
      {
        children: [{ abilities: {}, id: 'byok-model' }],
        id: 'byok-cloud',
        name: 'BYOK',
        source: 'builtin',
      },
    ] as any;

    it('finds an exact provider/model pair with its abilities', async () => {
      const { findChatModelInList } = await import('./useEnabledChatModels');

      expect(findChatModelInList(list, 'openrouter/auto', 'cheapvibecode')).toMatchObject({
        id: 'openrouter/auto',
      });
    });

    it('resolves a sibling managed provider spelling', async () => {
      const { findChatModelInList } = await import('./useEnabledChatModels');

      // Stored under the openrouter slot while the live list groups it under cheapvibecode.
      expect(findChatModelInList(list, 'openrouter/auto', 'openrouter')).toMatchObject({
        id: 'openrouter/auto',
      });
    });

    it('does not cross-match non-managed providers', async () => {
      const { findChatModelInList } = await import('./useEnabledChatModels');

      expect(findChatModelInList(list, 'byok-model', 'other-byok')).toBeUndefined();
      expect(findChatModelInList(list, 'chat-only', 'byok-cloud')).toBeUndefined();
    });

    it('returns undefined for unknown models', async () => {
      const { findChatModelInList } = await import('./useEnabledChatModels');

      expect(findChatModelInList(list, 'missing', 'cheapvibecode')).toBeUndefined();
    });
  });
});
