import {
  isRetiredManagedModel,
  MANAGED_PROVIDER_IDS,
  pickPreferredDefaultOpenRouterModelId,
} from '@lobechat/business-const';
import { useEffect } from 'react';

import { useAgentId } from '@/features/ChatInput/hooks/useAgentId';
import { useAgentModelSelection } from '@/features/ChatInput/hooks/useAgentModelSelection';
import { useTopicModel } from '@/features/ChatInput/hooks/useEffectiveModel';
import { useTopicId } from '@/features/ChatInput/hooks/useTopicId';
import { useEnabledChatModelsState } from '@/hooks/useEnabledChatModels';
import { useEventCallback } from '@/hooks/useEventCallback';
import { useAgentStore } from '@/store/agent';
import { agentByIdSelectors } from '@/store/agent/selectors';
import { aiProviderSelectors, useAiInfraStore } from '@/store/aiInfra';
import { useChatStore } from '@/store/chat';
import { type EnabledProviderWithModels } from '@/types/aiProvider';

interface ModelSelection {
  model: string;
  provider: string;
}

/**
 * Managed runtime ids all resolve to the live gateway at request time, so a
 * stored `openrouter/<model>` selection keeps working after a gateway cutover
 * to `cheapvibecode` (and vice versa) — as long as the model id itself is
 * still offered. Without this, a cutover reads as "every session revoked".
 */
const MANAGED_RUNTIME_PROVIDER_IDS: ReadonlySet<string> = new Set([
  ...MANAGED_PROVIDER_IDS,
  'aico',
  'lobehub',
]);

const isManagedRuntimeProviderId = (id: string): boolean =>
  MANAGED_RUNTIME_PROVIDER_IDS.has(id.trim().toLowerCase());

/**
 * Whether the model is selectable in the given list: exact provider match,
 * or — for managed traffic only — the same model id under any managed
 * provider alias (see above).
 */
export const isModelInList = (
  list: EnabledProviderWithModels[],
  model: string,
  provider: string,
): boolean => {
  if (isRetiredManagedModel(provider, model)) return false;
  if (list.find((item) => item.id === provider)?.children.some((item) => item.id === model)) {
    return true;
  }
  if (!isManagedRuntimeProviderId(provider)) return false;
  return list.some(
    (item) =>
      isManagedRuntimeProviderId(item.id) && item.children.some((child) => child.id === model),
  );
};

// Never manufacture a fallback outside the user's confirmed, scoped list.
// User-configured providers retain their own model names and ordering.
export const pickUnavailableModelFallback = (
  list: EnabledProviderWithModels[],
): ModelSelection | undefined => {
  for (const item of list) {
    const model = isManagedRuntimeProviderId(item.id)
      ? pickPreferredDefaultOpenRouterModelId(item.children.map((child) => child.id))
      : item.children[0]?.id;
    if (model) return { model, provider: item.id };
  }
};

/**
 * Auto-switch the session's model once its current model drops out of the
 * settled enabled list — wallet switch, admin revocation/disable, or model
 * deletion. Without this the chatbox sits on the "model unavailable" warning
 * until the user picks manually (and sends fail server-side).
 *
 * Judges the EFFECTIVE selection (active topic pin wins — it is what the
 * trigger shows and what the next send uses), not just the agent default:
 * judging the agent default parks revoked topic pins forever. On a switch,
 * both the agent default (when editable) and the topic pin are repaired, so
 * no stale reference survives.
 *
 * Fires on any settled-missing state — first sight included. "Missing" only
 * counts against a confirmed list (org allow-list/catalog actually loaded, see
 * `useEnabledChatModelsState`): a first-load error must never read as
 * "revoked" and clobber the user's model. Never fires for locked selections'
 * agent config (fixed agents, use-only access) — `selectModel` itself also
 * refuses those — but the user's own topic pin is still repaired, since the
 * alternative is every send failing.
 */
export const useAutoSwitchUnavailableModel = () => {
  const agentId = useAgentId();
  const { canSelectModel, isPreferenceLoading, model, provider, selectionPolicy, selectModel } =
    useAgentModelSelection(agentId);
  // Repair this composer's selection, including a carried-over pin before the
  // first message. A side panel must never rewrite the outer chat's topic.
  const topicId = useTopicId();
  const topicPin = useTopicModel();
  const setPendingNewTopicModel = useChatStore((s) => s.setPendingNewTopicModel);
  const updateTopicModel = useChatStore((s) => s.updateTopicModel);
  const {
    isDataConfirmed,
    isPending: isModelListPending,
    list: enabledChatModelList,
  } = useEnabledChatModelsState();
  const isAgentConfigLoading = useAgentStore(agentByIdSelectors.isAgentConfigLoadingById(agentId));
  const isModelConfigReady = useAiInfraStore((s) =>
    aiProviderSelectors.isInitAiProviderRuntimeState(s),
  );

  const isMemberOverridePending = selectionPolicy === 'member' && isPreferenceLoading;
  const isSettled =
    isModelConfigReady &&
    !isAgentConfigLoading &&
    !isMemberOverridePending &&
    !isModelListPending &&
    isDataConfirmed;

  // Per-level absence (agent default vs active topic pin — the pin is what
  // the trigger shows and what the next send uses), so a healthy agent
  // default is never rewritten just because the topic pin died (and vice
  // versa). Judging only the agent default parks revoked topic pins forever.
  const agentMissing =
    isSettled && !!model && !isModelInList(enabledChatModelList, model, provider ?? '');
  const pinMissing =
    isSettled &&
    !!topicPin &&
    !isModelInList(enabledChatModelList, topicPin.model, topicPin.provider);

  const fallback =
    agentMissing || pinMissing ? pickUnavailableModelFallback(enabledChatModelList) : undefined;
  const nextModel = fallback?.model;
  const nextProvider = fallback?.provider;
  const selectAgentModel = useEventCallback(selectModel);

  // Saving a pin updates the store before the async write finishes. Depend on
  // the actual selection, so re-renders cannot queue the same repair again.
  useEffect(() => {
    if (agentMissing && canSelectModel && nextModel && nextProvider) {
      void selectAgentModel({ model: nextModel, provider: nextProvider });
    }
  }, [
    agentId,
    agentMissing,
    canSelectModel,
    model,
    provider,
    nextModel,
    nextProvider,
    selectAgentModel,
  ]);

  useEffect(() => {
    if (!pinMissing || !nextModel || !nextProvider) return;
    const replacement = { model: nextModel, provider: nextProvider };
    if (topicId) void updateTopicModel(topicId, replacement);
    else setPendingNewTopicModel({ agentId, ...replacement });
  }, [
    agentId,
    pinMissing,
    nextModel,
    nextProvider,
    setPendingNewTopicModel,
    topicId,
    topicPin?.model,
    topicPin?.provider,
    updateTopicModel,
  ]);
};
