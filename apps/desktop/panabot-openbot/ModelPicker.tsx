import { createEffect, createMemo, onCleanup } from 'solid-js';

import type { PanabotModel } from '../src/common/panabot/contracts';
import type { PickerProvider, PickerSelection } from './arc-model-picker/types';
import type { WalletSelection } from './arc-model-picker/wallet-picker';
import { labelsFor } from './labels';
import { mountModelPicker } from './reactGuest.js';

export type { PickerSelection as ModelSelection } from './arc-model-picker/types';

const providers: Record<string, Pick<PickerProvider, 'mark' | 'name'>> = {
  'anthropic': { mark: 'claude', name: 'Anthropic' },
  'deepseek': { mark: 'deepseek', name: 'DeepSeek' },
  'google': { mark: 'gemini', name: 'Google' },
  'meta': { mark: 'meta', name: 'Meta' },
  'minimax': { mark: 'dot', name: 'MiniMax' },
  'mistralai': { mark: 'mistral', name: 'Mistral AI' },
  'moonshotai': { mark: 'dot', name: 'Moonshot AI' },
  'openai': { mark: 'openai', name: 'OpenAI' },
  'qwen': { mark: 'qwen', name: 'Qwen' },
  'x-ai': { mark: 'grok', name: 'xAI' },
  'z-ai': { mark: 'dot', name: 'Z.ai' },
};

function catalogProvider(id: string, fallback: string): PickerProvider {
  const known = providers[id];
  return {
    id,
    mark: known?.mark ?? 'dot',
    name: known?.name ?? (id ? id[0].toUpperCase() + id.slice(1).replaceAll('-', ' ') : fallback),
  };
}

export function ModelPicker(props: {
  disabled?: boolean;
  loading?: boolean;
  locale: string;
  models: PanabotModel[];
  onChange: (selection: PickerSelection) => void;
  portalMount?: HTMLElement;
  selection: PickerSelection;
  showSummary?: boolean;
  wallet?: WalletSelection;
}) {
  const copy = () => labelsFor(props.locale);
  const providerList = createMemo(() =>
    [...new Set(props.models.map(({ provider }) => provider))]
      .sort((a, b) => Number(a === '') - Number(b === ''))
      .map((id) => catalogProvider(id, copy().otherProviders)),
  );
  const models = createMemo(() => {
    const names = new Map(providerList().map(({ id, name }) => [id, name]));
    return props.models.map(
      ({ contextWindowTokens, description, id, label, pricing, provider, reasoningEfforts }) => ({
        blurb: description || names.get(provider) || '',
        context: contextWindowTokens,
        description,
        effort: reasoningEfforts,
        id,
        name: label,
        pricing,
        provider,
      }),
    );
  });
  const placeholder = () => {
    if (props.loading && !props.models.length) return copy().loadingModels;
    return props.models.length ? copy().chooseModel : copy().noModels;
  };
  const mount = (node: HTMLDivElement) => {
    const picker = mountModelPicker(node);
    createEffect(
      () => ({
        copy: copy(),
        direction: props.locale.startsWith('fa') ? ('rtl' as const) : ('ltr' as const),
        disabled: props.disabled,
        locale: props.locale,
        models: models(),
        onChange: props.onChange,
        placeholder: placeholder(),
        portalContainer: props.portalMount,
        providers: providerList(),
        selection: props.selection,
        showSummary: props.showSummary,
        wallet: props.wallet,
      }),
      picker.draw,
    );
    onCleanup(picker.dispose);
  };
  return (
    <div
      class="panabot-arc-picker"
      data-summary={props.showSummary ? '' : undefined}
      data-wallet={props.wallet ? '' : undefined}
      ref={mount}
    />
  );
}
