import { render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ModelSelect from './index';

const { billingState, guardState, selectState, storeState } = vi.hoisted(() => ({
  billingState: {
    context: { source: 'personal' } as {
      organizationId?: string;
      source: 'organization' | 'personal';
    },
  },
  guardState: {} as { isModelHidden?: (modelId: string, providerId: string) => boolean },
  selectState: { options: undefined as unknown, value: undefined as unknown },
  storeState: {
    builtinAiModelList: [],
    enabledAiProviders: [],
    enabledChatModelList: [
      {
        children: [
          { abilities: {}, displayName: 'Mini', id: 'mini' },
          { abilities: {}, displayName: 'Opus', id: 'opus' },
        ],
        id: 'lobehub',
        name: 'LobeHub',
      },
      {
        children: [{ abilities: {}, displayName: 'Opus', id: 'opus' }],
        id: 'openai',
        name: 'OpenAI',
      },
    ],
    isInitAiProviderRuntimeState: true,
    modelRedirects: {},
    toggleProviderEnabled: vi.fn(),
    toggleProviderModelEnabled: vi.fn(),
  },
}));

vi.mock('@lobehub/ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Select: ({ options, value }: { options?: unknown; value?: unknown }) => {
    selectState.options = options;
    selectState.value = value;
    return null;
  },
}));

vi.mock('@/features/AicoBilling/store', () => ({
  useAicoBillingStore: (selector: (s: typeof billingState) => unknown) => selector(billingState),
}));

// Managed-provider mode hides BYOK providers; these tests cover the BYOK
// catalog, so report unmanaged. The real hook returns undefined until loaded.
vi.mock('@/libs/swr', () => ({
  useClientDataSWR: (key: unknown) =>
    key === 'aico-provider-status' ? { data: { managed: false } } : { data: undefined },
}));

vi.mock('@/business/client/hooks/useBusinessModelListGuard', () => ({
  useBusinessModelListGuard: () => guardState,
}));

vi.mock('@/components/ModelSelect', () => ({
  ModelItemRender: () => null,
  ProviderItemRender: () => null,
  TAG_CLASSNAME: 'tag',
}));

vi.mock('@/store/aiInfra', () => ({
  aiProviderSelectors: {
    enabledAsrModelList: () => [],
    enabledEmbeddingModelList: () => [],
  },
  useAiInfraStore: (selector: (s: typeof storeState) => unknown) => selector(storeState),
}));

type Group = { options: { value: string }[] };

const optionValues = () =>
  (selectState.options as Group[]).flatMap((group) => group.options.map((option) => option.value));

describe('ModelSelect business-hidden models', () => {
  beforeEach(() => {
    guardState.isModelHidden = undefined;
    selectState.options = undefined;
    selectState.value = undefined;
  });

  it('offers every enabled chat model without a hidden predicate', () => {
    renderToStaticMarkup(<ModelSelect />);

    expect(optionValues()).toEqual(['lobehub/mini', 'lobehub/opus', 'openai/opus']);
  });

  it('leaves out the models the business guard hides', () => {
    guardState.isModelHidden = (modelId, providerId) =>
      providerId === 'lobehub' && modelId === 'opus';

    renderToStaticMarkup(<ModelSelect />);

    expect(optionValues()).toEqual(['lobehub/mini', 'openai/opus']);
  });

  it('does not include a removed or unavailable model in the options list and auto-switches to an available model', () => {
    const onChange = vi.fn();

    render(
      <ModelSelect value={{ model: 'removed-model', provider: 'openai' }} onChange={onChange} />,
    );

    expect(optionValues()).toEqual(['lobehub/mini', 'lobehub/opus', 'openai/opus']);
    expect(optionValues()).not.toContain('openai/removed-model');
    expect(selectState.value).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ model: 'mini', provider: 'lobehub' });
  });

  it('does not auto-switch when the selector is disabled or has no current value', () => {
    const onChange = vi.fn();

    render(
      <ModelSelect
        disabled
        value={{ model: 'removed-model', provider: 'openai' }}
        onChange={onChange}
      />,
    );
    render(<ModelSelect value={undefined} onChange={onChange} />);

    expect(onChange).not.toHaveBeenCalled();
  });
});
