import { INBOX_SESSION_ID } from '@lobechat/const';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  formatPanayarMessageForHistory,
  persistPanayarOnboardingConversation,
} from './persistConversation';
import type { PanayarChatMessage } from './types';

const mocks = vi.hoisted(() => ({
  createMessage: vi.fn(),
  createTopic: vi.fn(),
  getBuiltinAgent: vi.fn(),
  refreshTopic: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: {
    topic: {
      createTopic: {
        mutate: (...args: unknown[]) => mocks.createTopic(...args),
      },
    },
  },
}));

vi.mock('@/services/agent', () => ({
  agentService: {
    getBuiltinAgent: (...args: unknown[]) => mocks.getBuiltinAgent(...args),
  },
}));

vi.mock('@/services/message', () => ({
  messageService: {
    createMessage: (...args: unknown[]) => mocks.createMessage(...args),
  },
}));

vi.mock('@/store/chat', () => ({
  useChatStore: {
    getState: () => ({
      refreshTopic: mocks.refreshTopic,
    }),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createTopic.mockResolvedValue('topic-inbox-1');
  mocks.createMessage.mockResolvedValue({ id: 'msg-1' });
  mocks.getBuiltinAgent.mockResolvedValue({ id: 'agt-inbox-fetched' });
  mocks.refreshTopic.mockResolvedValue(undefined);
});

describe('persistPanayarOnboardingConversation', () => {
  it('formats assistant greetings and prompt results cleanly as markdown', () => {
    const formatted = formatPanayarMessageForHistory(
      {
        id: 'r1',
        result: {
          answers: ['Marketing', 'Captions', 'Short'],
          prompt: 'Write 3 captions',
          workExample: 'Turn product specs into captions.',
        },
        role: 'assistant',
        text: 'All set!',
        wave: true,
      },
      {
        exampleHeading: 'Practical example',
        promptHeading: 'Your prompt',
      },
    );

    expect(formatted).toContain('👋 All set!');
    expect(formatted).toContain('**Practical example**\nTurn product specs into captions.');
    expect(formatted).toContain('**Your prompt**\n```\nWrite 3 captions\n```');
  });

  it('creates a real inbox topic and saves every onboarding message in order', async () => {
    const messages: PanayarChatMessage[] = [
      { id: 'm1', role: 'assistant', text: 'سلام! من پانایار هستم.', wave: true },
      { id: 'm2', role: 'user', text: 'آره، بگو' },
    ];

    const topicId = await persistPanayarOnboardingConversation({
      exampleHeading: 'نمونه',
      inboxAgentId: 'agt-inbox-1',
      messages,
      promptHeading: 'پرامپت',
      title: 'آشنایی با پاناچت',
    });

    expect(topicId).toBe('topic-inbox-1');
    expect(mocks.createTopic).toHaveBeenCalledWith({
      agentId: 'agt-inbox-1',
      title: 'آشنایی با پاناچت',
      trigger: 'onboarding',
    });
    expect(mocks.createMessage).toHaveBeenNthCalledWith(1, {
      agentId: 'agt-inbox-1',
      content: '👋 سلام! من پانایار هستم.',
      role: 'assistant',
      topicId: 'topic-inbox-1',
    });
    expect(mocks.createMessage).toHaveBeenNthCalledWith(2, {
      agentId: 'agt-inbox-1',
      content: 'آره، بگو',
      role: 'user',
      topicId: 'topic-inbox-1',
    });
    expect(mocks.refreshTopic).toHaveBeenCalledTimes(1);
  });

  it('resolves the builtin inbox agent lazily when inboxAgentId is not yet hydrated in store', async () => {
    const topicId = await persistPanayarOnboardingConversation({
      exampleHeading: 'Example',
      inboxAgentId: undefined,
      messages: [{ id: 'm1', role: 'assistant', text: 'Hello!' }],
      promptHeading: 'Prompt',
      title: 'Getting started',
    });

    expect(mocks.getBuiltinAgent).toHaveBeenCalledWith(INBOX_SESSION_ID);
    expect(mocks.createTopic).toHaveBeenCalledWith({
      agentId: 'agt-inbox-fetched',
      title: 'Getting started',
      trigger: 'onboarding',
    });
    expect(topicId).toBe('topic-inbox-1');
  });

  it('returns undefined cleanly without throwing when persistence fails', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.createTopic.mockRejectedValue(new Error('network error'));

    const topicId = await persistPanayarOnboardingConversation({
      exampleHeading: 'Example',
      inboxAgentId: 'agt-inbox-1',
      messages: [{ id: 'm1', role: 'assistant', text: 'Hello!' }],
      promptHeading: 'Prompt',
      title: 'Getting started',
    });

    expect(topicId).toBeUndefined();
    errSpy.mockRestore();
  });
});
