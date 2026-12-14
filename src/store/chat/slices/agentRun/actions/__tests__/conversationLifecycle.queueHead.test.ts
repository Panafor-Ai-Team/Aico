import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAicoBillingStore } from '@/features/AicoBilling/store';
import { agentService } from '@/services/agent';
import { aiAgentService } from '@/services/aiAgent';
import { aiChatService } from '@/services/aiChat';
import { readQueue } from '@/store/chat/slices/operation/queueStorage';
import { getSessionStoreState } from '@/store/session';
import { useUserStore } from '@/store/user';

import { useChatStore } from '../../../../store';
import { messageMapKey } from '../../../../utils/messageMapKey';
import { drainQueuedTurn, sendQueuedTurn } from '../lifecycle/queuedFollowUp';
import { createMockAgentConfig, TEST_IDS } from './fixtures';
import { resetTestEnvironment, setupMockSelectors, spyOnMessageService } from './helpers';

vi.mock('@/libs/swr/useCacheScope', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isScopeTrusted: () => true,
}));

vi.mock('../transports/hetero/heterogeneousAgentExecutor', () => ({
  executeHeterogeneousAgent: vi.fn(),
}));

vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: {
    session: { updateSession: { mutate: vi.fn().mockResolvedValue(undefined) } },
  },
}));

const context = { agentId: TEST_IDS.SESSION_ID, threadId: null, topicId: TEST_IDS.TOPIC_ID };
const contextKey = messageMapKey(context);

beforeEach(() => {
  resetTestEnvironment();
  setupMockSelectors();
  spyOnMessageService();
  vi.spyOn(getSessionStoreState(), 'triggerSessionUpdate').mockResolvedValue(undefined);
  vi.spyOn(agentService, 'getAgentConfigById').mockResolvedValue(createMockAgentConfig() as any);
  vi.spyOn(aiAgentService, 'listQueuedFollowUps').mockResolvedValue([]);
  useUserStore.setState({ workspaceUserPreference: {} });

  act(() => {
    useChatStore.setState({
      executeClientAgent: vi.fn(),
      executeGatewayAgent: vi.fn(),
      isGatewayModeEnabled: () => false,
      mainInputEditor: null,
      // The run the queue waited behind has just completed.
      operations: {
        'op-done': {
          childOperationIds: [],
          context,
          id: 'op-done',
          metadata: { startTime: 1 },
          status: 'completed',
          type: 'execAgentRuntime',
        },
      } as any,
      operationsByContext: { [contextKey]: ['op-done'] },
      queuedMessages: {
        [contextKey]: [{ content: 'second', createdAt: 2, id: 'queued-2', interruptMode: 'soft' }],
      },
      refreshMessages: vi.fn(),
      refreshTopic: vi.fn(),
    });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('sendMessage of a queue head (Follow-up behavior: Queue)', () => {
  it('delivers the first payer exactly once in Steer mode and preserves the next payer through reload', async () => {
    const wallet = useAicoBillingStore.getState();
    const get = useChatStore.getState;
    try {
      const save = vi.spyOn(aiChatService, 'sendMessageInServer').mockResolvedValue({
        messages: [],
        topics: [],
        assistantMessageId: TEST_IDS.ASSISTANT_MESSAGE_ID,
        userMessageId: 'saved-personal',
      } as any);
      useChatStore.setState({ queuedMessages: {} });
      for (const id of ['personal', 'org']) {
        wallet.setContext(
          id === 'personal'
            ? { source: 'personal' }
            : { source: 'organization', organizationId: 'acme' },
        );
        get().enqueueMessage(contextKey, {
          id,
          content: id,
          createdAt: Date.now(),
          interruptMode: 'soft',
        });
      }
      wallet.setContext({ source: 'personal' });
      const turn = drainQueuedTurn(get, contextKey);
      expect(turn.messages.map((m) => m.id)).toEqual(['personal']);
      expect(readQueue(contextKey).map((m) => m.id)).toEqual(['personal', 'org']);
      const send = vi.spyOn(get(), 'sendMessage');
      const enqueue = vi.spyOn(get(), 'enqueueMessage');
      await act(async () => {
        await sendQueuedTurn(get, context, turn);
      });
      expect(enqueue).not.toHaveBeenCalled();
      expect(send.mock.calls[0][0].context?.expectedPayer).toEqual({ source: 'personal' });
      expect(save).toHaveBeenCalledTimes(1);
      expect(get().queuedMessages[contextKey].map((m) => m.id)).toEqual(['org']);
      expect(readQueue(contextKey).map((m) => m.id)).toEqual(['org']);
    } finally {
      useAicoBillingStore.setState(wallet);
      for (const message of readQueue(contextKey))
        get().removeQueuedMessage(contextKey, message.id);
    }
  });

  it('preserves the queued item if the wallet switches during preflight', async () => {
    const wallet = useAicoBillingStore.getState();
    const get = useChatStore.getState;
    try {
      useChatStore.setState({ queuedMessages: {} });
      wallet.setContext({ source: 'personal' });
      get().enqueueMessage(contextKey, {
        id: 'safe',
        content: 'test',
        createdAt: Date.now(),
        interruptMode: 'soft',
      });
      const save = vi
        .spyOn(aiChatService, 'sendMessageInServer')
        .mockResolvedValue({ messages: [], topics: [], assistantMessageId: 'a' } as any);
      const turn = drainQueuedTurn(get, contextKey);
      await act(async () => {
        const sending = sendQueuedTurn(get, context, turn);
        wallet.setContext({ source: 'organization', organizationId: 'other' });
        await sending;
      });
      expect(save).not.toHaveBeenCalled();
      expect(get().queuedMessages[contextKey].map((m) => m.id)).toEqual(['safe']);
      expect(readQueue(contextKey).map((m) => m.id)).toEqual(['safe']);
    } finally {
      useAicoBillingStore.setState(wallet);
      get().removeQueuedMessage(contextKey, 'safe');
    }
  });

  it('starts its own turn and leaves the rest of the queue behind it', async () => {
    const { result } = renderHook(() => useChatStore());
    const enqueue = vi.spyOn(result.current, 'enqueueMessage');

    await act(async () => {
      await result.current.sendMessage({ context, message: 'first', queueHead: true });
    });

    expect(enqueue).not.toHaveBeenCalled();
    expect(useChatStore.getState().queuedMessages[contextKey].map((m) => m.id)).toEqual([
      'queued-2',
    ]);
  });

  it('without the mark, a send behind a waiting queue joins it (legacy behavior)', async () => {
    const { result } = renderHook(() => useChatStore());
    const enqueue = vi.spyOn(result.current, 'enqueueMessage');

    await act(async () => {
      await result.current.sendMessage({ context, message: 'first' });
    });

    expect(enqueue).toHaveBeenCalledWith(
      contextKey,
      expect.objectContaining({ content: 'first' }),
      undefined,
    );
  });
});
