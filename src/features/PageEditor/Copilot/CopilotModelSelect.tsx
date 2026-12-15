import { ActionIcon, Center, createStaticStyles, Flexbox } from '@lobehub/ui';
import { ChevronDownIcon, Settings2Icon } from 'lucide-react';
import { memo, useCallback, useEffect, useState } from 'react';

import { getBrandedModelLabel } from '@/components/Branding/brandedModelId';
import ActionPopover from '@/features/ChatInput/ActionBar/components/ActionPopover';
import {
  isModelInList,
  pickUnavailableModelFallback,
} from '@/features/ChatInput/ChatInputNotice/useAutoSwitchUnavailableModel';
import { conversationSelectors, useConversationStore } from '@/features/Conversation';
import ModelSwitchPanel from '@/features/ModelSwitchPanel';
import ControlsForm from '@/features/ModelSwitchPanel/components/ControlsForm';
import { findChatModelInList, useEnabledChatModelsState } from '@/hooks/useEnabledChatModels';
import { usePermission } from '@/hooks/usePermission';
import { useAgentStore } from '@/store/agent';
import { agentByIdSelectors } from '@/store/agent/selectors';
import { aiModelSelectors, aiProviderSelectors, useAiInfraStore } from '@/store/aiInfra';

const styles = createStaticStyles(({ css, cssVar }) => ({
  chevron: css`
    color: ${cssVar.colorTextQuaternary};
  `,
  name: css`
    overflow: hidden;

    max-width: 120px;

    font-size: 12px;
    line-height: 1;
    color: ${cssVar.colorTextSecondary};
    text-overflow: ellipsis;
    white-space: nowrap;
  `,
  trigger: css`
    cursor: pointer;
    border-radius: 6px;

    :hover {
      background: ${cssVar.colorFillTertiary};
    }
  `,
}));

const CopilotModelSelect = memo(() => {
  const { allowed: canEdit } = usePermission('edit_own_content');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const agentId = useConversationStore(conversationSelectors.agentId);

  const [model, provider, isAgentConfigLoading, updateAgentConfigById] = useAgentStore((s) => [
    agentByIdSelectors.getAgentModelById(agentId)(s),
    agentByIdSelectors.getAgentModelProviderById(agentId)(s),
    agentByIdSelectors.isAgentConfigLoadingById(agentId)(s),
    s.updateAgentConfigById,
  ]);
  const {
    isDataConfirmed,
    isPending: isModelListPending,
    list: enabledChatModelList,
  } = useEnabledChatModelsState();
  const isModelConfigReady = useAiInfraStore(aiProviderSelectors.isInitAiProviderRuntimeState);

  const listedModel = findChatModelInList(enabledChatModelList, model, provider);
  const enabledModel = useAiInfraStore(aiModelSelectors.getEnabledModelById(model, provider));
  // Reasoning-family params are hidden below (hideReasoningParams), so gate on
  // the non-reasoning subset to avoid an empty popover for reasoning-only models
  const isModelHasExtendParams = useAiInfraStore(
    aiModelSelectors.isModelHasNonReasoningExtendParams(model, provider),
  );

  const isSettled =
    isModelConfigReady && !isAgentConfigLoading && !isModelListPending && isDataConfirmed;
  const isMissing = isSettled && !!model && !isModelInList(enabledChatModelList, model, provider);
  const fallback = isMissing ? pickUnavailableModelFallback(enabledChatModelList) : undefined;

  useEffect(() => {
    if (!canEdit || !isMissing || !fallback) return;
    void updateAgentConfigById(agentId, fallback);
  }, [agentId, canEdit, fallback, isMissing, model, provider, updateAgentConfigById]);

  const displayName = getBrandedModelLabel(
    model,
    listedModel?.displayName ?? enabledModel?.displayName,
  );

  const handleModelChange = useCallback(
    async (params: { model: string; provider: string }) => {
      if (!canEdit) return;

      await updateAgentConfigById(agentId, params);
    },
    [canEdit, agentId, updateAgentConfigById],
  );

  return (
    <Flexbox horizontal align={'center'}>
      <ModelSwitchPanel
        model={model}
        openOnHover={false}
        provider={provider}
        onModelChange={handleModelChange}
      >
        <Center
          horizontal
          className={styles.trigger}
          height={28}
          paddingInline={6}
          style={
            canEdit ? undefined : { cursor: 'not-allowed', opacity: 0.5, pointerEvents: 'none' }
          }
        >
          <Flexbox horizontal align={'center'} gap={2}>
            <span className={styles.name}>{displayName}</span>
            <ChevronDownIcon className={styles.chevron} size={12} />
          </Flexbox>
        </Center>
      </ModelSwitchPanel>
      {isModelHasExtendParams && (
        <ActionPopover
          content={<ControlsForm hideReasoningParams disabled={!canEdit} />}
          minWidth={350}
          open={settingsOpen}
          placement={'topRight'}
          trigger={'click'}
          onOpenChange={(open) => {
            if (!canEdit) return;

            setSettingsOpen(open);
          }}
        >
          <ActionIcon
            disabled={!canEdit}
            icon={Settings2Icon}
            size={{ blockSize: 28, size: 16 }}
            onClick={() => {
              if (!canEdit) return;

              setSettingsOpen(true);
            }}
          />
        </ActionPopover>
      )}
    </Flexbox>
  );
});

CopilotModelSelect.displayName = 'CopilotModelSelect';

export default CopilotModelSelect;
