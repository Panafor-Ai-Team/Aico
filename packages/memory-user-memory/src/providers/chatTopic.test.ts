import { topics, users } from '@lobechat/database/schemas';
import { getTestDB } from '@lobechat/database/test-utils';
import { MemorySourceType } from '@lobechat/types';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { LobeChatTopicContextProvider, LobeChatTopicResultRecorder } from './chatTopic';

const db = await getTestDB();

const job = {
  source: MemorySourceType.ChatTopic,
  sourceId: 'topic-1',
  userId: 'user-1',
};

describe('LobeChatTopicContextProvider', () => {
  it('should build XML topic context with messages and metadata', async () => {
    const provider = new LobeChatTopicContextProvider({
      conversations: [
        {
          content: 'Hello',
          createdAt: new Date('2024-03-01T10:00:00.000Z'),
          role: 'user',
        },
        {
          content: 'Hi there',
          createdAt: new Date('2024-03-01T10:01:00.000Z'),
          role: 'assistant',
        },
      ],
      topic: {
        createdAt: new Date('2024-03-01T09:00:00.000Z'),
        id: 'topic-1',
        metadata: { userMemoryExtractStatus: 'pending' },
        title: 'Daily chat',
        updatedAt: new Date('2024-03-01T10:02:00.000Z'),
      },
      topicId: 'topic-1',
    });

    const result = await provider.buildContext(job.userId);

    expect(result.context).toContain(
      '<chat_topic created_at="2024-03-01T09:00:00.000Z" id="topic-1" message_count="2" last_message_at="2024-03-01T10:01:00.000Z" updated_at="2024-03-01T10:02:00.000Z">',
    );
    expect(result.context).toContain('<topic_title>Daily chat</topic_title>');
    expect(result.context).toContain(
      '<topic_metadata>{"userMemoryExtractStatus":"pending"}</topic_metadata>',
    );
    expect(result.context).toContain(
      '<messages count="2"><message index="0" role="user" created_at="2024-03-01T10:00:00.000Z">Hello</message><message index="1" role="assistant" created_at="2024-03-01T10:01:00.000Z">Hi there</message></messages>',
    );
    expect(result.sourceId).toBe('topic-1');
    expect(result.userId).toBe('user-1');
  });
});

it('preserves concurrent topic metadata for completed and failed extraction', async () => {
  await db.insert(users).values({ id: job.userId });
  try {
    await db.insert(topics).values({ id: job.sourceId, userId: job.userId });
    const recorder = new LobeChatTopicResultRecorder({ database: db, topicId: job.sourceId });
    await db
      .update(topics)
      .set({ metadata: { workingDirectory: '/latest' } })
      .where(eq(topics.id, job.sourceId));
    await recorder.recordFail(job, new Error('interrupted'));
    expect(
      (await db.query.topics.findFirst({ where: eq(topics.id, job.sourceId) }))?.metadata,
    ).toMatchObject({ workingDirectory: '/latest', userMemoryExtractStatus: 'failed' });
    await recorder.recordComplete(job, { createdIds: [], layers: {}, processedMemoryCount: 1 });
    expect(
      (await db.query.topics.findFirst({ where: eq(topics.id, job.sourceId) }))?.metadata,
    ).toMatchObject({ workingDirectory: '/latest', userMemoryExtractStatus: 'completed' });
  } finally {
    await db.delete(users).where(eq(users.id, job.userId));
  }
});
