import { findImageModelByRequestedId, pickDefaultAutoImageModel } from '@lobechat/business-const';
import { useEffect, useMemo } from 'react';

import { useEnabledImageModels } from '@/hooks/useEnabledImageModels';
import { aiProviderSelectors, useAiInfraStore } from '@/store/aiInfra';
import { useGlobalStore } from '@/store/global';
import { systemStatusSelectors } from '@/store/global/selectors';
import { useImageStore } from '@/store/image';
import { DEFAULT_AI_IMAGE_MODEL } from '@/store/image/slices/generationConfig/initialState';
import { useUserStore } from '@/store/user';
import { authSelectors } from '@/store/user/selectors';
import { type EnabledProviderWithModels } from '@/types/aiProvider';

const checkModelEnabled = (
  enabledImageModelList: EnabledProviderWithModels[],
  provider: string,
  model: string,
) => {
  return enabledImageModelList.some(
    (p) =>
      p.id === provider && Boolean(findImageModelByRequestedId(p.children, (m) => m.id, model)),
  );
};

/** Fall back to the Nano Banana family when the default is missing from the list. */
export const PREFERRED_AI_IMAGE_MODEL_IDS = [
  DEFAULT_AI_IMAGE_MODEL,
  'openai/gpt-image-2',
  'google/gemini-3.1-flash-image-preview:image',
  'google/gemini-2.5-flash-image:image',
  'google/gemini-3-pro-image-preview:image',
] as const;

/**
 * Pick the best available Image Create model from the enabled list.
 * Prefers the product default (including OpenRouter's `openai/gpt-image-2`),
 * then Nano Banana ids / display names, then the first enabled model.
 */
export const resolvePreferredImageModel = (
  enabledImageModelList: EnabledProviderWithModels[],
): { model: string; provider: string } | undefined => {
  if (enabledImageModelList.length === 0) return undefined;

  const flat = enabledImageModelList.flatMap((providerGroup) =>
    providerGroup.children.map((child) => ({
      model: child.id,
      provider: providerGroup.id,
    })),
  );

  const pinned = pickDefaultAutoImageModel(flat, (entry) => entry.model);
  if (pinned) return pinned;

  for (const modelId of PREFERRED_AI_IMAGE_MODEL_IDS) {
    for (const providerGroup of enabledImageModelList) {
      const matched = findImageModelByRequestedId(providerGroup.children, (m) => m.id, modelId);
      if (matched) return { model: matched.id, provider: providerGroup.id };
    }
  }

  for (const providerGroup of enabledImageModelList) {
    const nanoBanana = providerGroup.children.find((m) =>
      /nano\s*banana/i.test(m.displayName || ''),
    );
    if (nanoBanana) return { model: nanoBanana.id, provider: providerGroup.id };
  }

  const firstProvider = enabledImageModelList[0];
  const firstModel = firstProvider?.children[0];
  if (firstProvider && firstModel) {
    return { model: firstModel.id, provider: firstProvider.id };
  }

  return undefined;
};

export const useFetchAiImageConfig = () => {
  const isStatusInit = useGlobalStore(systemStatusSelectors.isStatusInit);
  const isInitAiProviderRuntimeState = useAiInfraStore(
    aiProviderSelectors.isInitAiProviderRuntimeState,
  );

  const isAuthLoaded = useUserStore(authSelectors.isLoaded);
  const isLogin = useUserStore(authSelectors.isLogin);
  const isActualLogout = isAuthLoaded && isLogin === false;

  const isUserStateInit = useUserStore((s) => s.isUserStateInit);
  const isUserStateReady = isUserStateInit || isActualLogout;

  const { list: enabledImageModelList, isLoading } = useEnabledImageModels();

  const isReadyForInit =
    isStatusInit && isInitAiProviderRuntimeState && isUserStateReady && !isLoading;

  const { lastSelectedImageModel, lastSelectedImageProvider } = useGlobalStore((s) => ({
    lastSelectedImageModel: s.status.lastSelectedImageModel,
    lastSelectedImageProvider: s.status.lastSelectedImageProvider,
  }));
  const isInitializedImageConfig = useImageStore((s) => s.isInit);
  const currentModel = useImageStore((s) => s.model);
  const currentProvider = useImageStore((s) => s.provider);
  const initializeImageConfig = useImageStore((s) => s.initializeImageConfig);
  const setModelAndProviderOnSelect = useImageStore((s) => s.setModelAndProviderOnSelect);

  // Determine which model/provider to use for initialization
  const initParams = useMemo(() => {
    // 1. Try lastSelected if enabled
    if (
      lastSelectedImageModel &&
      lastSelectedImageProvider &&
      checkModelEnabled(enabledImageModelList, lastSelectedImageProvider, lastSelectedImageModel)
    ) {
      return { model: lastSelectedImageModel, provider: lastSelectedImageProvider };
    }

    // 2. Prefer the product default image model (bare gpt-image-2 or
    //    OpenRouter's openai/gpt-image-2) when present in the enabled list.
    const preferredDefault = resolvePreferredImageModel(enabledImageModelList);
    if (preferredDefault) return preferredDefault;

    // No enabled models
    return { model: undefined, provider: undefined };
  }, [lastSelectedImageModel, lastSelectedImageProvider, enabledImageModelList]);

  useEffect(() => {
    if (!isInitializedImageConfig && isReadyForInit) {
      initializeImageConfig(isLogin, initParams.model, initParams.provider, enabledImageModelList);
    }
  }, [
    isReadyForInit,
    isInitializedImageConfig,
    isLogin,
    initParams,
    initializeImageConfig,
    enabledImageModelList,
  ]);

  // Heal sticky defaults (e.g. OpenRouter before `:image` builtins existed) once
  // the enabled image list is ready and the current selection is unavailable.
  useEffect(() => {
    if (!isInitializedImageConfig || !isReadyForInit) return;
    if (enabledImageModelList.length === 0) return;
    if (checkModelEnabled(enabledImageModelList, currentProvider, currentModel)) return;

    const preferred = resolvePreferredImageModel(enabledImageModelList);
    if (!preferred) return;
    if (preferred.model === currentModel && preferred.provider === currentProvider) return;

    setModelAndProviderOnSelect(preferred.model, preferred.provider, enabledImageModelList);
  }, [
    isInitializedImageConfig,
    isReadyForInit,
    enabledImageModelList,
    currentModel,
    currentProvider,
    setModelAndProviderOnSelect,
  ]);
};
