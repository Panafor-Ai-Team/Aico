import { createStaticStyles, Select, type SelectProps, TooltipGroup } from '@lobehub/ui';
import { type ReactNode } from 'react';
import { memo, useEffect, useMemo } from 'react';

import { useBusinessModelListGuard } from '@/business/client/hooks/useBusinessModelListGuard';
import { ModelItemRender, ProviderItemRender, TAG_CLASSNAME } from '@/components/ModelSelect';
import {
  filterAicoManagedProviders,
  isAicoManagedRuntimeProvider,
} from '@/features/AicoBilling/isManagedRuntimeProvider';
import { pickUnavailableModelFallback } from '@/features/ChatInput/ChatInputNotice/useAutoSwitchUnavailableModel';
import { isAicoManagedProviderMode } from '@/features/Conversation/Error/isAicoManagedProviderMode';
import { useEnabledChatModelsState } from '@/hooks/useEnabledChatModels';
import { useEventCallback } from '@/hooks/useEventCallback';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { aiProviderSelectors, useAiInfraStore } from '@/store/aiInfra';
import { densityVars } from '@/styles/densityVars';
import { type EnabledProviderWithModels } from '@/types/aiProvider';
import { filterHiddenModels, filterRetiredManagedModels } from '@/utils/filterHiddenModels';

const prefixCls = 'ant';

/** Stable hook on every option's ItemIndicator so CSS can target it. */
const ITEM_INDICATOR_CLASSNAME = 'lobe-model-select-item-indicator';

const styles = createStaticStyles(({ css }) => ({
  popup: css`
    width: max(360px, var(--anchor-width));

    &.${prefixCls}-select-dropdown .${prefixCls}-select-item-option-grouped {
      padding-inline-start: ${densityVars.contentGap};
    }
  `,
  select: css`
    /* The base-ui Select applies className to the trigger root while the popup is
     * portaled away, so scoping directly under this class hides the popup-only
     * ability tags from the closed trigger without touching the list. */
    .${TAG_CLASSNAME} {
      display: none;
    }
  `,
}));

interface ModelOption {
  abilities?: Record<string, boolean>;
  id: string;
  label: ReactNode;
  provider: string;
  value: string;
}

const findMatchingProvider = (
  providers: EnabledProviderWithModels[],
  value: { model: string; provider?: string } | undefined,
  allowManagedAlias: boolean,
): string | undefined => {
  if (!value?.model) return undefined;

  if (
    value.provider &&
    providers.some(
      (provider) =>
        provider.id === value.provider &&
        provider.children.some((model) => model.id === value.model),
    )
  ) {
    return value.provider;
  }

  if (allowManagedAlias && (!value.provider || isAicoManagedRuntimeProvider(value.provider))) {
    return providers.find(
      (provider) =>
        isAicoManagedRuntimeProvider(provider.id) &&
        provider.children.some((model) => model.id === value.model),
    )?.id;
  }

  if (!value.provider) {
    return providers.find((provider) => provider.children.some((model) => model.id === value.model))
      ?.id;
  }

  return undefined;
};

const pickFallbackSelection = (
  providers: EnabledProviderWithModels[],
  modelType: 'asr' | 'chat' | 'embedding',
): { model: string; provider: string } | undefined => {
  if (modelType === 'chat') return pickUnavailableModelFallback(providers);

  for (const provider of providers) {
    const firstModel = provider.children[0];
    if (firstModel) return { model: firstModel.id, provider: provider.id };
  }

  return undefined;
};

interface ModelSelectProps extends Pick<
  SelectProps,
  | 'allowClear'
  | 'disabled'
  | 'labelRender'
  | 'loading'
  | 'placeholder'
  | 'size'
  | 'style'
  | 'variant'
> {
  defaultValue?: { model: string; provider?: string };
  initialWidth?: boolean;
  modelType?: 'asr' | 'chat' | 'embedding';
  onChange?: (props: { model: string; provider: string }) => void;
  /** Fired when the selection is cleared via `allowClear`. */
  onClear?: () => void;
  popupWidth?: number;
  /** Restrict selection to these provider ids. */
  providerIds?: string[];
  requiredAbilities?: (keyof EnabledProviderWithModels['children'][number]['abilities'])[];
  showAbility?: boolean;
  /** `undefined` renders the empty state (`placeholder`) instead of a selection. */
  value?: { model: string; provider?: string };
}

const ModelSelect = memo<ModelSelectProps>(
  ({
    value,
    onChange,
    onClear,
    allowClear,
    placeholder,
    showAbility: _showAbility = true,
    requiredAbilities,
    loading,
    disabled,
    labelRender,
    size,
    style,
    variant,
    initialWidth = false,
    popupWidth,
    modelType = 'chat',
    providerIds,
  }) => {
    const chatModelsState = useEnabledChatModelsState();
    const nonChatEnabledList = useAiInfraStore((s) =>
      modelType === 'embedding'
        ? aiProviderSelectors.enabledEmbeddingModelList(s)
        : modelType === 'asr'
          ? aiProviderSelectors.enabledAsrModelList(s)
          : [],
    );
    const { data: managedStatus } = useClientDataSWR('aico-provider-status', () =>
      lambdaClient.aicoBilling.getManagedProviderStatus.query(),
    );
    const enabledList = useMemo(() => {
      // Wallet-only product: chat, embeddings and ASR all go through managed providers.
      const base =
        modelType === 'chat'
          ? chatModelsState.list
          : filterRetiredManagedModels(
              isAicoManagedProviderMode(managedStatus?.managed)
                ? filterAicoManagedProviders(nonChatEnabledList)
                : nonChatEnabledList,
            );
      if (!providerIds) return base;
      const allowedProviderIds = new Set(providerIds);
      return base.filter((provider) => allowedProviderIds.has(provider.id));
    }, [chatModelsState.list, managedStatus?.managed, modelType, nonChatEnabledList, providerIds]);
    // Models a business policy leaves out (e.g. ones above the tier a workspace
    // admin allows this member) are not offered.
    const { isModelHidden } = useBusinessModelListGuard();
    const selectableList = useMemo(() => {
      const visible =
        modelType === 'chat' ? filterHiddenModels(enabledList, isModelHidden) : enabledList;
      if (!requiredAbilities || requiredAbilities.length === 0) {
        return visible.filter((provider) => provider.children.length > 0);
      }

      return visible
        .map((provider) => ({
          ...provider,
          children: provider.children.filter((model) =>
            requiredAbilities.every((ability) => Boolean(model.abilities?.[ability])),
          ),
        }))
        .filter((provider) => provider.children.length > 0);
    }, [enabledList, isModelHidden, modelType, requiredAbilities]);

    const isInitAiProviderRuntimeState = useAiInfraStore((s) => s.isInitAiProviderRuntimeState);

    const options = useMemo<SelectProps['options']>(() => {
      const getProviderModels = (provider: EnabledProviderWithModels) =>
        provider.children.map((model) => ({
          ...model,
          label: (
            <ModelItemRender
              {...model}
              {...model.abilities}
              provider={provider.id}
              showInfoTag={false}
            />
          ),
          provider: provider.id,
          title: model.displayName || model.id,
          value: `${provider.id}/${model.id}`,
        }));

      if (selectableList.length === 1) {
        return getProviderModels(selectableList[0]);
      }

      return selectableList
        .map((provider) => {
          const opts = getProviderModels(provider);
          if (opts.length === 0) return undefined;

          return {
            label: (
              <ProviderItemRender
                logo={provider.logo}
                name={provider.name}
                provider={provider.id}
                source={provider.source}
              />
            ),
            options: opts,
          };
        })
        .filter(Boolean) as SelectProps['options'];
    }, [selectableList]);

    const isSettled =
      isInitAiProviderRuntimeState &&
      (modelType !== 'chat' || (!chatModelsState.isPending && chatModelsState.isDataConfirmed));

    const matchedProvider = useMemo(
      () => findMatchingProvider(selectableList, value, modelType === 'chat'),
      [modelType, selectableList, value],
    );

    const fallback = useMemo(() => {
      if (!isSettled || !value?.model || matchedProvider) return undefined;
      return pickFallbackSelection(selectableList, modelType);
    }, [isSettled, matchedProvider, modelType, selectableList, value?.model]);

    const handleChangeStable = useEventCallback((next: { model: string; provider: string }) =>
      onChange?.(next),
    );

    // Automatically switch any unavailable/removed selection to an available model
    // (or normalize a managed provider alias to the live provider).
    useEffect(() => {
      if (disabled || !onChange || !isSettled || !value?.model) return;

      if (matchedProvider) {
        if (value.provider && matchedProvider !== value.provider) {
          handleChangeStable({ model: value.model, provider: matchedProvider });
        }
        return;
      }

      if (fallback) {
        handleChangeStable(fallback);
      }
    }, [
      disabled,
      fallback,
      handleChangeStable,
      isSettled,
      matchedProvider,
      onChange,
      value?.model,
      value?.provider,
    ]);

    const resolvedValue = !value?.model
      ? null
      : matchedProvider
        ? `${matchedProvider}/${value.model}`
        : isSettled
          ? null
          : `${value.provider}/${value.model}`;

    return (
      <TooltipGroup>
        <Select
          allowClear={allowClear}
          className={styles.select}
          classNames={{ itemIndicator: ITEM_INDICATOR_CLASSNAME }}
          defaultValue={resolvedValue}
          disabled={disabled}
          labelRender={labelRender}
          loading={loading}
          options={options}
          placeholder={placeholder}
          popupClassName={styles.popup}
          popupMatchSelectWidth={popupWidth === undefined ? false : popupWidth}
          size={size}
          value={resolvedValue}
          variant={variant}
          optionRender={(option) => (
            <ModelItemRender
              {...(option as ModelOption)}
              {...(option as ModelOption).abilities}
              provider={(option as ModelOption).provider}
              showInfoTag={false}
            />
          )}
          style={{
            minWidth: 200,
            width: initialWidth ? 'initial' : undefined,
            ...style,
          }}
          onChange={(next, option) => {
            if (next == null) {
              onClear?.();
              return;
            }

            const model = next.split('/').slice(1).join('/');
            onChange?.({ model, provider: (option as unknown as ModelOption).provider });
          }}
        />
      </TooltipGroup>
    );
  },
);

export default ModelSelect;
