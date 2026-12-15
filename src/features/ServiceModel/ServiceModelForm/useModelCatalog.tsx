import { type SelectOptions } from '@lobehub/ui';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useBusinessModelListGuard } from '@/business/client/hooks/useBusinessModelListGuard';
import { filterAicoManagedProviders } from '@/features/AicoBilling/isManagedRuntimeProvider';
import { isAicoManagedProviderMode } from '@/features/Conversation/Error/isAicoManagedProviderMode';
import { useEnabledChatModels } from '@/hooks/useEnabledChatModels';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { aiProviderSelectors, useAiInfraStore } from '@/store/aiInfra';
import { filterRetiredManagedModels } from '@/utils/filterHiddenModels';

import { decisionModelProviders } from '../decisionModelProviders';
import { type ModelRef } from '../serviceModelState';
import ModelLabel from './ModelLabel';

/** `vision` is the chat models that can read images. */
export type ModelKind = 'asr' | 'chat' | 'decision' | 'embedding' | 'vision';

// lobe-design-ignore DETAIL-NO-EMPTY: with no enabled model the picker still offers its follow item, so the list is never empty
export const toOptionValue = ({ model, provider }: ModelRef) => `${provider}/${model}`;

/**
 * The enabled models of one kind as Select option groups, plus a resolver from
 * `{ provider, model }` to the option value it was rendered with.
 */
export const useModelOptions = (kind: ModelKind) => {
  const { t } = useTranslation('setting');
  const decisionModels = useAiInfraStore((s) => s.enabledAiModels);
  const enabledProviders = useAiInfraStore((s) => s.enabledAiProviders);
  const runtimeConfig = useAiInfraStore((s) => s.aiProviderRuntimeConfig);
  const chatProviders = useEnabledChatModels();
  const nonChatProviders = useAiInfraStore((s) =>
    kind === 'embedding'
      ? aiProviderSelectors.enabledEmbeddingModelList(s)
      : kind === 'asr'
        ? aiProviderSelectors.enabledAsrModelList(s)
        : [],
  );
  const { data: managedStatus } = useClientDataSWR('aico-provider-status', () =>
    lambdaClient.aicoBilling.getManagedProviderStatus.query(),
  );

  // Chat-model kinds leave out what a business policy hides from this user
  // (e.g. models above the tier a workspace admin allows), like every picker.
  const { isModelHidden } = useBusinessModelListGuard();

  const groups = useMemo<SelectOptions>(() => {
    const scopeNonChat = <T extends { children: { id: string }[]; id: string }>(list: T[]): T[] =>
      filterRetiredManagedModels(
        isAicoManagedProviderMode(managedStatus?.managed) ? filterAicoManagedProviders(list) : list,
      );
    const candidates =
      kind === 'decision'
        ? scopeNonChat(
            decisionModelProviders(decisionModels ?? [], enabledProviders ?? [], runtimeConfig),
          )
        : kind === 'chat' || kind === 'vision'
          ? chatProviders
          : scopeNonChat(nonChatProviders);
    const hideable = kind === 'chat' || kind === 'vision' || kind === 'decision';
    const withModels = candidates
      .map((provider) => ({
        ...provider,
        children: provider.children.filter(
          (model) =>
            (kind !== 'vision' || model.abilities?.vision) &&
            !(hideable && isModelHidden?.(model.id, provider.id)),
        ),
      }))
      .filter((provider) => provider.children.length > 0);

    return withModels.map((provider) => ({
      // With one provider the group is just 「指定模型」; otherwise the provider
      // name tells apart the same model served by different providers.
      label: withModels.length === 1 ? t('serviceModel.customModel') : provider.name,
      options: provider.children.map((model) => ({
        label: <ModelLabel model={model.id} name={model.displayName || model.id} />,
        title: model.displayName || model.id,
        value: toOptionValue({ model: model.id, provider: provider.id }),
      })),
    }));
  }, [
    chatProviders,
    decisionModels,
    enabledProviders,
    isModelHidden,
    kind,
    managedStatus?.managed,
    nonChatProviders,
    runtimeConfig,
    t,
  ]);

  /** Option value → model ref; the model id may itself contain slashes. */
  const parseValue = useCallback((value: string): ModelRef => {
    const [provider, ...rest] = value.split('/');
    return { model: rest.join('/'), provider };
  }, []);

  return { groups, parseValue };
};

/** Display name of any model, enabled or not, falling back to its id. */
export const useModelName = () => {
  const chat = useAiInfraStore((s) => s.enabledChatModelList);
  const embedding = useAiInfraStore(aiProviderSelectors.enabledEmbeddingModelList);
  const asr = useAiInfraStore(aiProviderSelectors.enabledAsrModelList);
  const builtin = useAiInfraStore((s) => s.builtinAiModelList);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const model of builtin) if (model.displayName) map.set(model.id, model.displayName);
    for (const provider of [...(chat || []), ...embedding, ...asr])
      for (const model of provider.children)
        if (model.displayName) map.set(model.id, model.displayName);
    return map;
  }, [asr, builtin, chat, embedding]);

  return useCallback((ref?: ModelRef) => (ref ? names.get(ref.model) || ref.model : ''), [names]);
};
