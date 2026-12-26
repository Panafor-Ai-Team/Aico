import { ActionIcon, Flexbox } from '@lobehub/ui';
import { PlusIcon } from 'lucide-react';
import { memo, type ReactNode, useMemo } from 'react';

import {
  getBusinessChatInputSendAreaPrefix,
  useBusinessChatInputAlerts,
  useBusinessChatInputSendDisabled,
} from '@/business/client/hooks/useBusinessChatInputSendAreaPrefix';
import { useFundsBlockedComposerCue } from '@/features/AicoBilling';
import {
  type ActionKeys,
  ChatInputProvider,
  DesktopChatInput,
  type SendButtonHandler,
} from '@/features/ChatInput';
import ActionBar from '@/features/ChatInput/ActionBar';
import Upload from '@/features/ChatInput/ActionBar/Upload';
import DeviceSwitcher from '@/features/ChatInput/ControlBar/DeviceSwitcher';
import { resolveControlBarView } from '@/features/ChatInput/ControlBar/resolveControlBarView';
import { useChatInputResourceAccess } from '@/features/ChatInput/hooks/useChatInputResourceAccess';
import { useEffectiveAgentMode } from '@/features/ChatInput/hooks/useEffectiveAgentMode';
import { useAgentStore } from '@/store/agent';
import { agentByIdSelectors } from '@/store/agent/selectors';
import { useChatStore } from '@/store/chat';
import { useDensity } from '@/styles/density';

import type { HomeMode } from '../types';
import { HOME_INPUT_METRICS, HOME_UPLOAD_CONTEXT_KEY } from './constants';
import DeviceSelectSkeleton from './DeviceSelectSkeleton';
import ModeSelect from './ModeSelect';

// Home starts a new conversation, so its `+` carries only the rows that act on
// the message itself (see `LauncherPlus`).
const leftActions: ActionKeys[] = ['launcherPlus'];
const rightActions: ActionKeys[] = ['model'];

/** Clearance from the container edge to the round controls sitting in its corners. */
const ACTION_BAR_INSET = 8;

/**
 * Where the run started from Home executes. It is the same execution-target
 * control the agent's own conversation shows, and the same pick: a Home send
 * opens a new conversation with this agent, so choosing here and choosing in
 * that conversation's composer must be one setting, not two.
 *
 * Gated like the conversation control bar: a pending access or config check
 * holds the chip's place, and an agent in chat mode runs nowhere, so it has no
 * device to pick. Lives in this file because it is the lazily loaded editor
 * entry, the one Home module allowed to reach into ChatInput.
 */
const DeviceSelect = ({ agentId = '' }: { agentId?: string }) => {
  const { canShowControls, isAccessLoading } = useChatInputResourceAccess();
  const isAgentConfigLoading = useAgentStore((s) =>
    agentByIdSelectors.isAgentConfigLoadingById(agentId)(s),
  );
  const { isAgentRuntimeMode, isPreferenceLoading } = useEffectiveAgentMode(agentId);

  const view = resolveControlBarView({
    agentId,
    canShowControls,
    isAccessLoading,
    isAgentConfigLoading,
    isPreferenceLoading,
  });

  if (view === 'hidden') return null;
  if (view === 'skeleton') return <DeviceSelectSkeleton />;
  if (!isAgentRuntimeMode) return null;

  // The composer sits near the top of Home, so the menu opens downward like the
  // `+` menu beside it.
  return <DeviceSwitcher agentId={agentId} placement={'bottomLeft'} />;
};

export interface HomeEditorInputProps {
  agentId?: string;
  contextSelectionKey: string;
  initialValue: string;
  isAgentConfigLoading: boolean;
  loading: boolean;
  mode?: HomeMode;
  onModeChange?: (mode: HomeMode) => void;
  onValueChange: (value: string) => void;
  placeholder?: ReactNode;
  send: SendButtonHandler;
}

const HomeEditorInput = memo<HomeEditorInputProps>(
  ({
    agentId,
    contextSelectionKey,
    initialValue,
    isAgentConfigLoading,
    loading,
    mode = 'chat',
    onModeChange,
    onValueChange,
    placeholder,
    send,
  }) => {
    const billingSendDisabled = useBusinessChatInputSendDisabled(agentId);
    const businessAlerts = useBusinessChatInputAlerts(agentId);
    const { onMarkdownContentChange: withFundsBlockedCue } = useFundsBlockedComposerCue(agentId);
    const handleMarkdownContentChange = useMemo(
      () => withFundsBlockedCue(onValueChange),
      [onValueChange, withFundsBlockedCue],
    );
    const { density } = useDensity();
    const { bodyHeight, radius, sendButtonSize } = HOME_INPUT_METRICS[density];
    const inputContainerProps = useMemo(
      () => ({
        minHeight: bodyHeight,
        resize: false,
        style: {
          borderRadius: radius,
          boxShadow: '0 1px 2px rgba(0,0,0,.03), 0 12px 32px rgba(0,0,0,.04)',
        },
      }),
      [bodyHeight, radius],
    );

    const actionBarStyle = useMemo(
      () => ({
        paddingBlockEnd: ACTION_BAR_INSET,
        paddingInline: ACTION_BAR_INSET,
      }),
      [],
    );

    return (
      <ChatInputProvider
        agentId={agentId}
        allowExpand={false}
        contextSelectionKey={contextSelectionKey}
        leftActions={leftActions}
        rightActions={rightActions}
        slashPlacement="bottom"
        // Every Home send opens a new conversation, so this composer has no
        // topic. `null` keeps its device, model and directory controls off the
        // global active topic, which belongs to whichever conversation set it,
        // not to the one this send creates.
        topicId={null}
        uploadContextKey={HOME_UPLOAD_CONTEXT_KEY}
        chatInputEditorRef={(instance) => {
          if (!instance) return;
          useChatStore.setState({ mainInputEditor: instance });
        }}
        sendButtonProps={{
          disabled: loading || isAgentConfigLoading || billingSendDisabled,
          generating: loading,
          onStop: () => {},
          shape: 'round',
          size: sendButtonSize,
        }}
        onMarkdownContentChange={handleMarkdownContentChange}
        onSend={send}
      >
        <Flexbox gap={0}>
          {businessAlerts}
          <DesktopChatInput
            actionBarStyle={actionBarStyle}
            dropdownPlacement="bottomLeft"
            initialContent={initialValue}
            inputContainerProps={inputContainerProps}
            placeholder={placeholder}
            sendAreaPrefix={getBusinessChatInputSendAreaPrefix()}
            showControlBar={false}
            leftContent={
              <Flexbox horizontal align={'center'} gap={4}>
                {onModeChange && <ModeSelect value={mode} onChange={onModeChange} />}
                {mode === 'chat' && agentId && <DeviceSelect agentId={agentId} />}
                {isAgentConfigLoading ? (
                  <ActionIcon disabled icon={PlusIcon} size={'small'} />
                ) : mode === 'task' ? (
                  <Upload includeKnowledge={false} />
                ) : (
                  <ActionBar disableCollapse dropdownPlacement="bottomLeft" />
                )}
              </Flexbox>
            }
          />
        </Flexbox>
      </ChatInputProvider>
    );
  },
);

HomeEditorInput.displayName = 'HomeEditorInput';

export default HomeEditorInput;
