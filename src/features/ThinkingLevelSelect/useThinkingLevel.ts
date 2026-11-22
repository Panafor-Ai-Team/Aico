'use client';

import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useAgentStore } from '@/store/agent';
import { chatConfigByIdSelectors } from '@/store/agent/selectors';
import { aiModelSelectors, useAiInfraStore } from '@/store/aiInfra';

const REASONING_EFFORT_LEVELS = ['low', 'medium', 'high'] as const;
type ReasoningEffortLevel = (typeof REASONING_EFFORT_LEVELS)[number];

/**
 * Whether the selected model exposes a thinking level on the wire
 * (`reasoning_effort`). Callers use it to skip rendering their own wrapper.
 */
export const useSupportsReasoningEffort = (model?: string, provider?: string) =>
  useAiInfraStore(aiModelSelectors.modelExtendParams(model ?? '', provider ?? ''))?.includes(
    'reasoningEffort',
  ) ?? false;

/**
 * Read and write the thinking level (`chatConfig.reasoningEffort`) of one agent.
 * Shared by the composer action bar and the Agent Profile so both edit one value.
 */
export const useThinkingLevel = (agentId: string, model?: string, provider?: string) => {
  const { t } = useTranslation('setting');
  const supportsReasoningEffort = useSupportsReasoningEffort(model, provider);
  const updateAgentChatConfigById = useAgentStore((s) => s.updateAgentChatConfigById);
  const reasoningEffort = useAgentStore(
    (s) => chatConfigByIdSelectors.getChatConfigById(agentId)(s).reasoningEffort,
  );

  const value = useMemo((): ReasoningEffortLevel => {
    if (
      typeof reasoningEffort === 'string' &&
      REASONING_EFFORT_LEVELS.includes(reasoningEffort as ReasoningEffortLevel)
    ) {
      return reasoningEffort as ReasoningEffortLevel;
    }

    return 'medium';
  }, [reasoningEffort]);

  const options = useMemo(
    () =>
      REASONING_EFFORT_LEVELS.map((level) => ({
        label: t(`settingModel.reasoningEffort.options.${level}`),
        value: level,
      })),
    [t],
  );

  const setValue = useCallback(
    (next: unknown) => {
      if (typeof next !== 'string') return;
      if (!REASONING_EFFORT_LEVELS.includes(next as ReasoningEffortLevel)) return;

      void updateAgentChatConfigById(agentId, { reasoningEffort: next as ReasoningEffortLevel });
    },
    [agentId, updateAgentChatConfigById],
  );

  return {
    options,
    setValue,
    supported: Boolean(agentId) && supportsReasoningEffort,
    value,
  };
};
