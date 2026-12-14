import { AGENT_CHAT_TOPIC_URL, AGENT_CHAT_URL } from '@lobechat/const';
import { toast } from '@lobehub/ui';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useActiveWorkspaceSlug } from '@/business/client/hooks/useActiveWorkspaceSlug';
import { buildTaskHandoffPath } from '@/features/AgentTaskManager/taskHandoff';
import { getDraft, saveDraft } from '@/features/ChatInput/draftStorage';
import type { SendButtonHandler } from '@/features/ChatInput/store/initialState';
import { buildMessageContextSelections } from '@/features/ChatInput/utils/contextSelections';
import { useResourceAccess } from '@/features/ResourcePermission/useResourceAccess';
import { useHomeDailyBrief } from '@/hooks/useHomeDailyBrief';
import { usePermission } from '@/hooks/usePermission';
import { useQueryRoute } from '@/hooks/useQueryRoute';
import { agentService } from '@/services/agent';
import { useAgentStore } from '@/store/agent';
import { builtinAgentSelectors } from '@/store/agent/selectors';
import { useChatStore } from '@/store/chat';
import { messageMapKey } from '@/store/chat/utils/messageMapKey';
import { fileChatSelectors, useFileStore } from '@/store/file';
import { useGlobalStore } from '@/store/global';
import { useHomeStore } from '@/store/home';
import { useTaskStore } from '@/store/task';
import { appendEditorDocument } from '@/utils/appendEditorDocument';

import { useResolvedHomeAgentId } from '../AgentSelect/useResolvedHomeAgentId';
import type { HomeMode } from '../types';
import { HOME_UPLOAD_CONTEXT_KEY } from './constants';
import { appendTaskAttachments } from './taskAttachments';
import { taskNameFromMessage } from './taskName';

/**
 * Trim trailing ellipsis the LLM uses on hint placeholders so the sent
 * message doesn't carry the cosmetic suffix.
 */
const stripHintEllipsis = (hint: string): string => hint.replace(/\s*(?:\.{3,}|…)\s*$/, '').trim();

/**
 * Make sure the agent's config is hydrated into `agentMap` before we call
 * `sendMessage`. Without this, sending to an agent the user just picked from
 * the home AgentSelect (and never opened in this session) silently fails:
 * `sendMessage` reaches `getAgentConfigById(agentId)` which returns `undefined`
 * from `agentMap`, the `{ model, provider }` destructure throws, and the
 * surrounding catch swallows it — so the chat page mounts with optimistic
 * messages but the runtime never starts.
 */
const ensureAgentConfigLoaded = async (agentId: string): Promise<void> => {
  const agentState = useAgentStore.getState();
  if (agentState.agentMap[agentId]) return;
  const config = await agentService.getAgentConfigById(agentId);
  if (config) agentState.internal_dispatchAgentMap(agentId, config);
};

type EditorDocument = Record<string, unknown>;

/**
 * Put a refused Home send back in the composer of the conversation it moved to.
 *
 * A Home send does not wait for the run to start: it navigates to the agent's
 * blank conversation and clears the Home editor immediately. When the server
 * then refuses the run (for example, the plan's concurrent-run limit),
 * `sendMessage` restores the text into the editor captured at send time, which
 * is the unmounted Home editor. The conversation composer reads its draft only
 * on mount or on a draft-key change, so without this the message is lost.
 *
 * - The conversation composer is mounted on that blank conversation: write
 *   into it.
 * - Otherwise: save it under the blank-conversation draft key, which the
 *   composer reads when it mounts.
 *
 * Either target may already hold content the user typed there; the refused
 * message is appended after it so neither is lost.
 */
const restoreRefusedSendToConversation = ({
  agentId,
  editorData,
  homeEditor,
}: {
  agentId: string;
  editorData: EditorDocument | undefined;
  /** The Home composer that sent the message; only its identity is compared. */
  homeEditor: unknown;
}) => {
  // A hint-only send has no typed content to give back.
  if (!editorData) return;

  const { activeAgentId, activeTopicId, mainInputEditor } = useChatStore.getState();
  const conversationEditor =
    mainInputEditor && mainInputEditor !== homeEditor ? mainInputEditor : undefined;

  if (conversationEditor && activeAgentId === agentId && !activeTopicId) {
    const current = conversationEditor.getJSONState();
    conversationEditor.setJSONState(
      conversationEditor.getMarkdownContent().trim() && current
        ? appendEditorDocument(current, editorData)
        : editorData,
    );
    return;
  }

  const draftKey = messageMapKey({ agentId, topicId: null });
  const existingDraft = getDraft(draftKey);
  saveDraft(draftKey, existingDraft ? appendEditorDocument(existingDraft, editorData) : editorData);
};

export const useSend = (mode: HomeMode = 'chat') => {
  const toggleTaskPanel = useGlobalStore((s) => s.toggleTaskAgentPanel);
  const pending = useRef<{ key: string; identifier: string } | null>(null);
  const submitting = useRef(false);
  const [startingTask, setStartingTask] = useState(false);
  const { t } = useTranslation('home');
  const router = useQueryRoute();
  const activeWorkspaceSlug = useActiveWorkspaceSlug();
  const sendMessage = useChatStore((s) => s.sendMessage);
  const clearChatUploadFileList = useFileStore((s) => s.clearChatUploadFileList);
  const clearChatContextSelections = useFileStore((s) => s.clearChatContextSelections);
  const restoreChatContextSelections = useFileStore((s) => s.restoreChatContextSelections);

  const homeInputLoading = useHomeStore((s) => s.homeInputLoading);

  const inboxAgentId = useAgentStore(builtinAgentSelectors.inboxAgentId);
  const { agentId: selectedAgentId } = useResolvedHomeAgentId();
  const agentId = selectedAgentId;
  // Invalidate an in-flight handoff when the user changes modes, agents,
  // workspaces or leaves Home. An old task must never redirect a new composer.
  const composerVersion = useRef(0);
  useLayoutEffect(
    () => () => {
      composerVersion.current += 1;
    },
    [activeWorkspaceSlug, mode, selectedAgentId],
  );
  const contextSelectionKey = `home:chat:${selectedAgentId ?? 'unresolved'}`;
  const { allowed: canCreateContent } = usePermission('create_content');
  const agentVisibility = useAgentStore((s) =>
    selectedAgentId ? s.agentMap[selectedAgentId]?.visibility : undefined,
  );
  const gatedResourceId =
    selectedAgentId && selectedAgentId !== inboxAgentId && agentVisibility !== 'private'
      ? selectedAgentId
      : undefined;
  const { canUseResource } = useResourceAccess('agent', gatedResourceId);

  // Daily-brief hint paired with the fixed Home greeting. Pressing Enter on an
  // empty input accepts that hint without changing the visible pair.
  const { currentPair } = useHomeDailyBrief();

  const send = useCallback<SendButtonHandler>(
    async ({ getEditorData, getMarkdownContent }) => {
      const { inputMessage, mainInputEditor } = useChatStore.getState();
      // Prefer the live editor content over the cached `inputMessage`.
      // `onMarkdownContentChange` is wired through the editor's async
      // `onChange`, so a fast type-then-Enter sequence can fire before the
      // cache catches up and the empty-message guard would bail incorrectly.
      const typed = (getMarkdownContent?.() ?? inputMessage ?? '').trim();
      const fileList = fileChatSelectors.chatUploadFileList(HOME_UPLOAD_CONTEXT_KEY)(
        useFileStore.getState(),
      );
      const contextList = fileChatSelectors.chatContextSelections(contextSelectionKey)(
        useFileStore.getState(),
      );
      const { sendAsAgent, sendAsGroup, sendAsWrite, sendAsResearch, inputActiveMode } =
        useHomeStore.getState();

      // If the user pressed Enter on an empty input, fall back to the
      // currently displayed daily-brief hint (with cosmetic ellipsis stripped)
      // and rotate the carousel so the next press shows / sends a different
      // pair.
      const hint = mode === 'chat' && currentPair?.hint ? stripHintEllipsis(currentPair.hint) : '';
      const usedHint = !typed && !!hint;
      const message = typed || hint;

      // When falling back to the hint, the editor is empty — but its JSON
      // state still contains root nodes (e.g. `{ type: 'doc' }`), which is
      // truthy under `Object.keys(editorData).length > 0`. That makes the
      // user-message renderer take the RichTextMessage branch and draw
      // nothing, so the chat shows a blank user bubble while the agent
      // happily processes the hint text. Skip editorData in that case so
      // the renderer falls back to the markdown `content`.
      const editorData = usedHint
        ? undefined
        : (getEditorData?.() ?? mainInputEditor?.getJSONState());

      if (!canCreateContent) return;

      if (submitting.current || ((mode === 'task' || !inputActiveMode) && !canUseResource)) return;
      if (mode === 'task') {
        const issue = !message
          ? 'dashboard.task.instructionRequired'
          : contextList.length
            ? 'dashboard.task.unsupportedContext'
            : fileList.some((f) => f.status !== 'success' || !f.fileUrl)
              ? 'dashboard.task.attachmentsNotReady'
              : undefined;
        if (issue) {
          toast.error(t(issue));
          return;
        }
      }

      // Require input content (except for default inbox which can have files/context)
      if (!message && fileList.length === 0 && contextList.length === 0) return;

      let submitted = false;
      submitting.current = true;
      try {
        if (mode === 'task') {
          if (!selectedAgentId) return;
          setStartingTask(true);
          const version = composerVersion.current;
          const { createTask, runTask } = useTaskStore.getState();
          const key = JSON.stringify([
            activeWorkspaceSlug,
            selectedAgentId,
            message,
            editorData,
            fileList.map((f) => f.id),
          ]);
          // A failed run leaves a persisted task. Retry that task only for the identical draft.
          if (pending.current?.key !== key) {
            const task = await createTask({
              assigneeAgentId: selectedAgentId,
              editorData: appendTaskAttachments(editorData, message, fileList),
              instruction: message,
              name: taskNameFromMessage(message),
              visibility: activeWorkspaceSlug ? 'private' : undefined,
            });
            if (!task?.identifier) throw new Error('Missing created task identifier');
            pending.current = { identifier: task.identifier, key };
          }
          const result = await runTask(pending.current.identifier, undefined, {
            throwOnError: true,
          });
          if (!result?.topicId) throw new Error('Missing task run topic');
          pending.current = null;
          if (version !== composerVersion.current) return;
          const current = useChatStore.getState();
          const files = useFileStore.getState();
          if (
            current.mainInputEditor !== mainInputEditor ||
            (getMarkdownContent?.() ?? current.inputMessage ?? '').trim() !== typed ||
            JSON.stringify(getEditorData?.() ?? current.mainInputEditor?.getJSONState()) !==
              JSON.stringify(editorData) ||
            fileChatSelectors.chatContextSelections(contextSelectionKey)(files).length ||
            JSON.stringify(
              fileChatSelectors
                .chatUploadFileList(HOME_UPLOAD_CONTEXT_KEY)(files)
                .map((f) => f.id),
            ) !== JSON.stringify(fileList.map((f) => f.id))
          )
            return;
          submitted = true;
          toggleTaskPanel(true);
          router.push(buildTaskHandoffPath(selectedAgentId, result.topicId));
          return;
        }
        const { contextSelections, pageSelections } = buildMessageContextSelections(contextList);

        switch (inputActiveMode) {
          case 'agent': {
            await sendAsAgent({
              contextSelections,
              editorData,
              message,
              pageSelections,
              workspaceSlug: activeWorkspaceSlug,
            });
            submitted = true;
            break;
          }

          case 'group': {
            await sendAsGroup({
              contextSelections,
              editorData,
              message,
              pageSelections,
              workspaceSlug: activeWorkspaceSlug,
            });
            submitted = true;
            break;
          }

          case 'write': {
            await sendAsWrite({
              contextSelections,
              editorData,
              message,
              pageSelections,
              workspaceSlug: activeWorkspaceSlug,
            });
            submitted = true;
            break;
          }

          case 'research': {
            await sendAsResearch(message);
            submitted = true;
            break;
          }

          default: {
            if (!selectedAgentId) return;

            await ensureAgentConfigLoaded(selectedAgentId);

            sendMessage({
              context: {
                agentId: selectedAgentId,
                isolatedTopic: true,
                ...(activeWorkspaceSlug ? { workspaceSlug: activeWorkspaceSlug } : {}),
              },
              contextSelections,
              contexts: contextList,
              editorData,
              files: fileList,
              message,
              onPreflightFailure: () => {
                const draftKey = messageMapKey({ agentId: selectedAgentId, topicId: null });
                useFileStore.getState().restoreChatUploadFileList(draftKey, fileList);
                restoreChatContextSelections(draftKey, contextList);
                restoreRefusedSendToConversation({
                  agentId: selectedAgentId,
                  editorData,
                  homeEditor: mainInputEditor,
                });
              },
              onTopicCreated: (topicId) => {
                router.replace(AGENT_CHAT_TOPIC_URL(selectedAgentId, topicId, false));
              },
              pageSelections,
            });

            submitted = true;
            router.push(AGENT_CHAT_URL(selectedAgentId, false));
          }
        }
      } catch (error) {
        console.error('[home:send]', error);
        toast.error(t('dashboard.submitFailed'));
      } finally {
        // Preserve the complete draft when creation or execution fails. The
        // editor, files and context are one unit from the user's perspective.
        submitting.current = false;
        if (mode === 'task') setStartingTask(false);
        if (submitted) {
          clearChatUploadFileList(
            HOME_UPLOAD_CONTEXT_KEY,
            fileList.map((f) => f.id),
          );
          clearChatContextSelections(contextSelectionKey);
          mainInputEditor?.clearContent();
        }
      }
    },
    [
      activeWorkspaceSlug,
      mode,
      toggleTaskPanel,
      sendMessage,
      clearChatContextSelections,
      restoreChatContextSelections,
      clearChatUploadFileList,
      contextSelectionKey,
      router,
      currentPair,
      inboxAgentId,
      selectedAgentId,
      canUseResource,
      canCreateContent,
      t,
    ],
  );

  return {
    agentId,
    contextSelectionKey,
    loading: homeInputLoading || startingTask,
    send,
  };
};
