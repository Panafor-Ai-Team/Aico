import { INBOX_SESSION_ID } from '@lobechat/const';

import { lambdaClient } from '@/libs/trpc/client';
import { agentService } from '@/services/agent';
import { messageService } from '@/services/message';
import { useChatStore } from '@/store/chat';

import type { PanayarChatMessage } from './types';

export interface PersistPanayarConversationParams {
  exampleHeading: string;
  inboxAgentId?: string | null;
  messages: readonly PanayarChatMessage[];
  promptHeading: string;
  title: string;
}

export const formatPanayarMessageForHistory = (
  message: PanayarChatMessage,
  headings: { exampleHeading: string; promptHeading: string },
): string => {
  const parts: string[] = [];
  if (message.text.trim()) {
    parts.push(message.wave ? `👋 ${message.text.trim()}` : message.text.trim());
  }

  if (message.result) {
    if (message.result.workExample.trim()) {
      parts.push(`**${headings.exampleHeading}**\n${message.result.workExample.trim()}`);
    }
    if (message.result.prompt.trim()) {
      parts.push(`**${headings.promptHeading}**\n\`\`\`\n${message.result.prompt.trim()}\n\`\`\``);
    }
  }

  return parts.join('\n\n');
};

/**
 * Persists the Panayar onboarding conversation into the user's real Inbox agent
 * as a real Topic + ordered Messages so opening Panayar in the sidebar shows
 * the exact past conversation ready to continue.
 *
 * Best-effort: returns `undefined` on failure so onboarding completion is never blocked.
 */
export const persistPanayarOnboardingConversation = async ({
  exampleHeading,
  inboxAgentId,
  messages,
  promptHeading,
  title,
}: PersistPanayarConversationParams): Promise<string | undefined> => {
  if (messages.length === 0) return undefined;

  try {
    let resolvedInboxId = inboxAgentId ?? undefined;
    if (!resolvedInboxId) {
      const builtinInbox = await agentService.getBuiltinAgent(INBOX_SESSION_ID);
      resolvedInboxId = builtinInbox?.id;
    }

    if (!resolvedInboxId) return undefined;

    const topicId = await lambdaClient.topic.createTopic.mutate({
      agentId: resolvedInboxId,
      title,
      trigger: 'onboarding',
    });

    if (!topicId) return undefined;

    for (const msg of messages) {
      const content = formatPanayarMessageForHistory(msg, { exampleHeading, promptHeading });
      if (!content) continue;

      await messageService.createMessage({
        agentId: resolvedInboxId,
        content,
        role: msg.role,
        topicId,
      });
    }

    // Refresh the topic cache best-effort so Panayar's sidebar topic list shows it immediately.
    void useChatStore
      .getState()
      .refreshTopic()
      .catch(() => {});

    return topicId;
  } catch (error) {
    console.error('[PanayarStep] failed to persist onboarding conversation to inbox:', error);
    return undefined;
  }
};
