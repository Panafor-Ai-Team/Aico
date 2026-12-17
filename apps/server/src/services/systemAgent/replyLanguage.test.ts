// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import type { LobeChatDatabase } from '@/database/type';

import { SystemAgentService } from './index';

const { getInfoForAIGeneration, initServerModelRuntime } = vi.hoisted(() => ({
  getInfoForAIGeneration: vi.fn(),
  initServerModelRuntime: vi.fn(),
}));

vi.mock('@/database/models/user', () => ({
  UserModel: class {
    getUserSettings = async () => ({});
    static getInfoForAIGeneration = getInfoForAIGeneration;
  },
}));

vi.mock('@/server/services/aico/serverModelRuntime', () => ({ initServerModelRuntime }));

describe('SystemAgentService reply language', () => {
  it('does not force the account fallback onto automatic task handoffs', async () => {
    getInfoForAIGeneration.mockResolvedValueOnce({ responseLanguage: 'fa-IR' });
    const service = new SystemAgentService({} as LobeChatDatabase, 'user-1');
    expect(await service.getUserLocale()).toBeUndefined();
  });

  it.each([
    [undefined, "language of the user's latest message"],
    ['en-US', 'locale code: en-US'],
  ])(
    'uses the prompt or a chosen language for server titles (%s)',
    async (preferredReplyLanguage, expected) => {
      getInfoForAIGeneration.mockResolvedValueOnce({
        preferredReplyLanguage,
        responseLanguage: preferredReplyLanguage || 'fa-IR',
      });
      const generateObject = vi.fn().mockResolvedValue({ title: 'Title' });
      initServerModelRuntime.mockResolvedValueOnce({ generateObject });
      const service = new SystemAgentService({} as LobeChatDatabase, 'user-1');
      await service.generateTopicTitle({
        lastAssistantContent: 'I can help.',
        topicId: 'topic-a',
        userPrompt: 'از خودت بگو',
      });
      expect(generateObject.mock.calls[0][0].messages[0].content).toContain(expected);
    },
  );
});
