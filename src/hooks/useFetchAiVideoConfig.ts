import { useEffect, useMemo } from 'react';

import { useEnabledVideoModels } from '@/hooks/useEnabledVideoModels';
import { aiProviderSelectors, useAiInfraStore } from '@/store/aiInfra';
import { useGlobalStore } from '@/store/global';
import { systemStatusSelectors } from '@/store/global/selectors';
import { useUserStore } from '@/store/user';
import { authSelectors } from '@/store/user/selectors';
import { useVideoStore } from '@/store/video';
import {
  DEFAULT_AI_VIDEO_MODEL,
  DEFAULT_AI_VIDEO_PROVIDER,
} from '@/store/video/slices/generationConfig/initialState';
import { type EnabledProviderWithModels } from '@/types/aiProvider';

const checkModelEnabled = (
  enabledVideoModelList: EnabledProviderWithModels[],
  provider: string,
  model: string,
) => {
  return enabledVideoModelList.some(
    (p) => p.id === provider && p.children.some((m) => m.id === model),
  );
};

export const useFetchAiVideoConfig = () => {
  const isStatusInit = useGlobalStore(systemStatusSelectors.isStatusInit);
  const isInitAiProviderRuntimeState = useAiInfraStore(
    aiProviderSelectors.isInitAiProviderRuntimeState,
  );

  const isAuthLoaded = useUserStore(authSelectors.isLoaded);
  const isLogin = useUserStore(authSelectors.isLogin);
  const isActualLogout = isAuthLoaded && isLogin === false;

  const isUserStateInit = useUserStore((s) => s.isUserStateInit);
  const isUserStateReady = isUserStateInit || isActualLogout;

  const { list: enabledVideoModelList, isLoading } = useEnabledVideoModels();

  const isReadyForInit =
    isStatusInit && isInitAiProviderRuntimeState && isUserStateReady && !isLoading;

  const { lastSelectedVideoModel, lastSelectedVideoProvider } = useGlobalStore((s) => ({
    lastSelectedVideoModel: s.status.lastSelectedVideoModel,
    lastSelectedVideoProvider: s.status.lastSelectedVideoProvider,
  }));
  const isInitializedVideoConfig = useVideoStore((s) => s.isInit);
  const currentModel = useVideoStore((s) => s.model);
  const currentProvider = useVideoStore((s) => s.provider);
  const initializeVideoConfig = useVideoStore((s) => s.initializeVideoConfig);
  const setModelAndProviderOnSelect = useVideoStore((s) => s.setModelAndProviderOnSelect);

  // Determine which model/provider to use for initialization
  const initParams = useMemo(() => {
    // 1. Try lastSelected if enabled
    if (
      lastSelectedVideoModel &&
      lastSelectedVideoProvider &&
      checkModelEnabled(enabledVideoModelList, lastSelectedVideoProvider, lastSelectedVideoModel)
    ) {
      return { model: lastSelectedVideoModel, provider: lastSelectedVideoProvider };
    }

    // 2. Try default model from any enabled provider (prefer default provider first)
    if (
      checkModelEnabled(enabledVideoModelList, DEFAULT_AI_VIDEO_PROVIDER, DEFAULT_AI_VIDEO_MODEL)
    ) {
      return { model: undefined, provider: undefined }; // Use initialState defaults
    }
    const providerWithDefaultModel = enabledVideoModelList.find((p) =>
      p.children.some((m) => m.id === DEFAULT_AI_VIDEO_MODEL),
    );
    if (providerWithDefaultModel) {
      return { model: DEFAULT_AI_VIDEO_MODEL, provider: providerWithDefaultModel.id };
    }

    // 3. Fallback to first enabled model
    const firstProvider = enabledVideoModelList[0];
    const firstModel = firstProvider?.children[0];
    if (firstProvider && firstModel) {
      return { model: firstModel.id, provider: firstProvider.id };
    }

    // No enabled models
    return { model: undefined, provider: undefined };
  }, [lastSelectedVideoModel, lastSelectedVideoProvider, enabledVideoModelList]);

  useEffect(() => {
    if (!isInitializedVideoConfig && isReadyForInit) {
      initializeVideoConfig(isLogin, initParams.model, initParams.provider, enabledVideoModelList);
    }
  }, [
    isReadyForInit,
    isInitializedVideoConfig,
    isLogin,
    initParams,
    initializeVideoConfig,
    enabledVideoModelList,
  ]);

  // Heal a selection that is no longer offered (e.g. a retired generator kept as
  // the last-selected model) once the enabled list is ready, as Create → Image does.
  useEffect(() => {
    if (!isInitializedVideoConfig || !isReadyForInit) return;
    if (enabledVideoModelList.length === 0) return;
    if (checkModelEnabled(enabledVideoModelList, currentProvider, currentModel)) return;

    const preferred =
      initParams.model && initParams.provider
        ? { model: initParams.model, provider: initParams.provider }
        : { model: DEFAULT_AI_VIDEO_MODEL, provider: DEFAULT_AI_VIDEO_PROVIDER };
    if (!checkModelEnabled(enabledVideoModelList, preferred.provider, preferred.model)) return;
    if (preferred.model === currentModel && preferred.provider === currentProvider) return;

    setModelAndProviderOnSelect(preferred.model, preferred.provider, enabledVideoModelList);
  }, [
    isInitializedVideoConfig,
    isReadyForInit,
    enabledVideoModelList,
    currentModel,
    currentProvider,
    initParams,
    setModelAndProviderOnSelect,
  ]);
};
