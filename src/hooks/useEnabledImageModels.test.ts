import { BRANDING_NAME, DEFAULT_PROVIDER } from '@lobechat/business-const';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { session } = vi.hoisted(() => ({ session: { signedIn: true } }));
vi.mock('@/store/user', () => ({
  useUserStore: () => session.signedIn,
}));
vi.mock('@/store/user/slices/auth/selectors', () => ({
  authSelectors: { isLogin: () => session.signedIn },
}));

const useAiInfraStore = vi.fn();
const useAicoBillingStore = vi.fn();
const useClientDataSWR = vi.fn();
const getAiProviderModelList = vi.fn();

vi.mock('@/store/aiInfra', () => ({
  aiProviderSelectors: {
    enabledVideoModelList: (state: { enabledVideoModelList: unknown }) =>
      state.enabledVideoModelList,
    enabledImageModelList: (state: { enabledImageModelList: unknown }) =>
      state.enabledImageModelList,
  },
  useAiInfraStore: (selector: (state: unknown) => unknown) => useAiInfraStore(selector),
}));

vi.mock('@/features/AicoBilling/store', () => ({
  useAicoBillingStore: (selector: (state: unknown) => unknown) => useAicoBillingStore(selector),
}));

vi.mock('@/libs/swr', () => ({
  useClientDataSWR: (...args: unknown[]) => useClientDataSWR(...args),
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

describe('useEnabledImageModels', () => {
  beforeEach(() => {
    session.signedIn = true;
    vi.resetModules();
    vi.clearAllMocks();
    useAicoBillingStore.mockImplementation((selector: (state: unknown) => unknown) =>
      selector({ context: { source: 'personal' } }),
    );
    useAiInfraStore.mockImplementation((selector: (state: unknown) => unknown) =>
      selector({
        enabledImageModelList: [
          {
            children: [{ id: 'gpt-image-2' }],
            id: DEFAULT_PROVIDER,
            name: BRANDING_NAME,
            source: 'builtin',
          },
          { children: [{ id: 'gemini-image' }], id: 'google', name: 'Google', source: 'builtin' },
        ],
      }),
    );
    useClientDataSWR.mockImplementation(() => ({ data: undefined }));
  });

  it('waits for the signed-in payer before exposing personal models and permits guest previews', async () => {
    useAicoBillingStore.mockImplementation((select) => select({ context: null }));
    useClientDataSWR.mockImplementation(() => ({ data: { managed: true } }));
    const { useEnabledImageModels } = await import('./useEnabledImageModels');
    const { result, rerender } = renderHook(() => useEnabledImageModels());
    expect(result.current.isLoading).toBe(true);
    expect(result.current.list).toEqual([]);
    session.signedIn = false;
    rerender();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.list[0].id).toBe(DEFAULT_PROVIDER);
  });

  it('keeps only managed providers when managed mode is on', async () => {
    useClientDataSWR.mockImplementation((key: unknown) => {
      if (key === 'aico-provider-status') return { data: { managed: true } };
      return { data: undefined };
    });

    const { useEnabledImageModels } = await import('./useEnabledImageModels');
    const { result } = renderHook(() => useEnabledImageModels());

    expect(result.current.list.map((provider) => provider.id)).toEqual([DEFAULT_PROVIDER]);
  });

  it('does not fetch the org allow-list in personal mode', async () => {
    useClientDataSWR.mockImplementation((key: unknown) => {
      if (key === 'aico-provider-status') return { data: { managed: true } };
      return { data: undefined };
    });

    const { useEnabledImageModels } = await import('./useEnabledImageModels');
    renderHook(() => useEnabledImageModels());

    const allowedCalls = useClientDataSWR.mock.calls.filter(
      ([key]) => Array.isArray(key) && key[0] === 'aico-my-allowed-models',
    );
    expect(allowedCalls).toHaveLength(0);
  });

  it('fires the managed catalog fetch on mount even before the billing context resolves', async () => {
    useAicoBillingStore.mockImplementation((selector: (state: unknown) => unknown) =>
      selector({ context: null }),
    );
    useClientDataSWR.mockImplementation((key: unknown, fetcher?: () => unknown) => {
      if (key === 'aico-provider-status') return { data: { managed: true } };
      if (Array.isArray(key) && key[0] === 'aico-managed-model-catalog') {
        fetcher?.();
        return { data: undefined };
      }
      return { data: undefined };
    });

    const { useEnabledImageModels } = await import('./useEnabledImageModels');
    renderHook(() => useEnabledImageModels());

    const catalogKeys = useClientDataSWR.mock.calls
      .filter(([key]) => Array.isArray(key) && key[0] === 'aico-managed-model-catalog')
      .map(([key]) => key);

    // Shared org-independent key, mirroring the chat model list.
    expect(catalogKeys).toEqual([['aico-managed-model-catalog']]);
    expect(getAiProviderModelList).toHaveBeenCalledTimes(1);
    expect(getAiProviderModelList).toHaveBeenCalledWith(DEFAULT_PROVIDER);
  });

  it('keys the org allow-list by organization while the catalog key stays shared', async () => {
    useAicoBillingStore.mockImplementation((selector: (state: unknown) => unknown) =>
      selector({ context: { organizationId: 'org-1', source: 'organization' } }),
    );
    useClientDataSWR.mockImplementation((key: unknown) => {
      if (key === 'aico-provider-status') return { data: { managed: true } };
      return { data: undefined };
    });

    const { useEnabledImageModels } = await import('./useEnabledImageModels');
    renderHook(() => useEnabledImageModels());

    const keys = useClientDataSWR.mock.calls.map(([key]) => key);
    expect(keys).toContainEqual(['aico-my-allowed-models', 'org-1']);
    for (const key of ['aico-my-allowed-models', 'aico-managed-model-catalog']) {
      const config = useClientDataSWR.mock.calls.find(([value]) => value?.[0] === key)?.[2];
      expect(config?.refreshInterval).toBeGreaterThan(0);
    }
    const catalogKeys = keys.filter(
      (key) => Array.isArray(key) && key[0] === 'aico-managed-model-catalog',
    );
    expect(catalogKeys).toEqual([['aico-managed-model-catalog']]);
  });

  it('on org wallet shows only team-granted image models and hides the rest', async () => {
    useAicoBillingStore.mockImplementation((selector: (state: unknown) => unknown) =>
      selector({ context: { organizationId: 'org-1', source: 'organization' } }),
    );
    useClientDataSWR.mockImplementation((key: unknown) => {
      if (key === 'aico-provider-status') return { data: { managed: true } };
      if (Array.isArray(key) && key[0] === 'aico-my-allowed-models') {
        return { data: { modelIds: ['gateway/img-allowed'] } };
      }
      if (Array.isArray(key) && key[0] === 'aico-managed-model-catalog') {
        return {
          data: [
            { abilities: {}, displayName: 'Allowed', id: 'gateway/img-allowed', type: 'image' },
            { abilities: {}, displayName: 'Blocked', id: 'gateway/img-blocked', type: 'image' },
            {
              abilities: {},
              displayName: 'Disabled',
              enabled: false,
              id: 'gateway/img-disabled',
              type: 'image',
            },
            { abilities: {}, displayName: 'Chat model', id: 'gateway/chat-model', type: 'chat' },
          ],
        };
      }
      return { data: undefined };
    });

    const { useEnabledImageModels } = await import('./useEnabledImageModels');
    const { result } = renderHook(() => useEnabledImageModels());

    expect(result.current.list).toHaveLength(1);
    expect(result.current.list[0].id).toBe(DEFAULT_PROVIDER);
    expect(result.current.list[0].name).toBe(BRANDING_NAME);
    expect(result.current.list[0].children.map((model) => model.id)).toEqual([
      'gateway/img-allowed',
    ]);
  });
});

it('switches video options with the payer and never offers an ungranted video to a team', async () => {
  const { useEnabledVideoModels } = await import('./useEnabledVideoModels');
  let org = true;
  const videos = [
    { id: 'minimax-video-h3', type: 'video' },
    { id: 'kling-video-v3', type: 'video' },
  ];
  useAiInfraStore.mockImplementation((select) =>
    select({
      enabledVideoModelList: [{ id: DEFAULT_PROVIDER, children: videos, name: BRANDING_NAME }],
    }),
  );
  useAicoBillingStore.mockImplementation((select) =>
    select({
      context: org ? { source: 'organization', organizationId: 'o' } : { source: 'personal' },
    }),
  );
  useClientDataSWR.mockImplementation((key) => {
    if (key === 'aico-provider-status') return { data: { managed: true } };
    if (key?.[0] === 'aico-my-allowed-models') return { data: { modelIds: ['kling-video-v3'] } };
    return { data: videos };
  });
  const { result, rerender } = renderHook(() => useEnabledVideoModels());
  expect(result.current.list[0].children.map((model) => model.id)).toEqual(['kling-video-v3']);
  org = false;
  rerender();
  expect(result.current.list[0].children).toHaveLength(2);
});
