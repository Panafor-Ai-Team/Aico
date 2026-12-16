import type { UIChatMessage } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import { MessagesEngine } from './MessagesEngine';
import type { MessagesEngineParams } from './types';

const message = (id: string, role: 'assistant' | 'user', content: string) =>
  ({ content, id, role }) as UIChatMessage;

const processMessages = (overrides: Partial<MessagesEngineParams>) =>
  new MessagesEngine({
    enableSystemDate: false,
    messages: [message('msg-1', 'user', 'Hello')],
    model: 'gpt-4',
    provider: 'openai',
    ...overrides,
  }).process();

describe('MessagesEngine agent identity', () => {
  it('appends the agent identity after the system role', async () => {
    const result = await processMessages({
      agentIdentity: { name: '芙莉莲', title: '魔法使' },
      systemRole: 'You are a helpful assistant.',
    });

    const system = result.messages[0];
    expect(system.role).toBe('system');
    expect(system.content).toContain('You are a helpful assistant.');
    expect(system.content).toContain('<name>芙莉莲</name>');
    expect(system.content).toContain('<title>魔法使</title>');
  });

  it('keeps the current assistant name distinct from a listed default agent and previous replies', async () => {
    const result = await processMessages({
      agentIdentity: { name: ' باران ', title: 'مربی' },
      agentManagementContext: {
        availableAgents: [{ id: 'inbox', title: 'پانا' }],
        currentAgent: { id: 'custom', name: 'باران', title: 'مربی' },
      },
      enableAgentMode: true,
      messages: [
        message('msg-1', 'user', 'سلام'),
        message('msg-2', 'assistant', 'اسمم پاناست.'),
        message('msg-3', 'user', 'خودت را معرفی می‌کنی؟'),
      ],
      model: 'glm-5.3-flash',
      modelDisplayName: 'GLM 5.3 Flash',
      provider: 'cheapvibecode',
      systemRole: 'به فارسی و کوتاه پاسخ بده.',
    });

    const system = result.messages.find((message) => message.role === 'system');
    expect(system?.content).toContain('به فارسی و کوتاه پاسخ بده.');
    expect(system?.content).toContain('The user knows you as "باران"');
    expect(system?.content).toContain(
      'using this exact name, even if an earlier reply used another name',
    );
    expect(system?.content).toContain('<title>مربی</title>');
    expect(system?.content).toContain('GLM 5.3 Flash');
    expect(
      result.messages.some((message) =>
        String(message.content).includes('<agent id="inbox">پانا</agent>'),
      ),
    ).toBe(true);
    expect(result.messages.at(-1)?.content).toContain('خودت را معرفی می‌کنی؟');
  });

  it('uses the current title after a rename without rewriting the earlier reply', async () => {
    const first = await processMessages({
      agentIdentity: { name: 'پانا' },
      contextReplay: { invocationId: 'previous' },
    });
    const result = await processMessages({
      agentIdentity: { name: ' ', title: 'باران' },
      contextReplay: { invocationId: 'next' },
      messages: [
        message('msg-1', 'user', 'Hello'),
        {
          ...message('previous', 'assistant', 'اسمم پاناست.'),
          metadata: { contextReplay: first.metadata.contextReplaySnapshot },
        },
        message('msg-2', 'user', 'خودت را معرفی می‌کنی؟'),
      ],
    });

    const system = result.messages.find((item) => item.role === 'system');
    expect(system?.content).toContain('The user knows you as "باران"');
    expect(system?.content).not.toContain('پانا');
    expect(result.messages.find((item) => item.role === 'assistant')?.content).toBe('اسمم پاناست.');
  });

  it('injects identity even without a system role', async () => {
    const result = await processMessages({ agentIdentity: { name: '芙莉莲' } });

    const system = result.messages[0];
    expect(system.role).toBe('system');
    expect(system.content).toContain('<name>芙莉莲</name>');
  });

  it('suppresses identity in group chat — GroupContextInjector owns it there', async () => {
    const result = await processMessages({
      agentGroup: { currentAgentId: 'agent-1' },
      agentIdentity: { name: '芙莉莲' },
      systemRole: 'You are a helpful assistant.',
    });

    const system = result.messages.find((m) => m.role === 'system');
    expect(system?.content).not.toContain('<agent_identity>');
  });
});
