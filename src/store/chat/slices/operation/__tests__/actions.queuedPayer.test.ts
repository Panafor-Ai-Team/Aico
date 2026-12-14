import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAicoBillingStore } from '@/features/AicoBilling/store';
import { useChatStore } from '@/store/chat/store';

import { readQueue } from '../queueStorage';

vi.mock('@/libs/swr/useCacheScope', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isScopeTrusted: () => true,
}));

describe('queued draft persistence', () => {
  beforeEach(() => {
    useChatStore.setState(useChatStore.getInitialState());
  });

  it('holds a restored draft when the organization wallet changes', () => {
    const wallet = useAicoBillingStore.getState();
    const chat = useChatStore.getState();
    try {
      wallet.setContext({ source: 'organization', organizationId: 'original' });
      chat.enqueueMessage('billing', {
        id: 'pin',
        content: 'draft',
        createdAt: Date.now(),
        interruptMode: 'soft',
      });
      wallet.setContext({ source: 'organization', organizationId: 'other' });
      expect(readQueue('billing')[0].aicoBilling).toMatchObject({ organizationId: 'original' });
      expect(chat.drainQueuedMessages('billing')).toEqual([]);
      wallet.setContext({ source: 'organization', organizationId: 'original' });
      expect(chat.drainQueuedMessages('billing')).toHaveLength(1);
    } finally {
      useAicoBillingStore.setState(wallet);
    }
  });
  it('drains only the prefix for the current wallet without skipping a different payer', () => {
    const wallet = useAicoBillingStore.getState();
    const chat = useChatStore.getState();
    try {
      for (const id of ['one', 'two', 'three']) {
        wallet.setContext(
          id === 'two' ? { source: 'personal' } : { source: 'organization', organizationId: 'org' },
        );
        chat.enqueueMessage('mix', {
          content: id,
          createdAt: Date.now(),
          id,
          interruptMode: 'soft',
        });
      }
      expect(chat.drainQueuedMessages('mix').map(({ id }) => id)).toEqual(['one']);
      expect(chat.drainQueuedMessages('mix')).toEqual([]);
      expect(readQueue('mix').map(({ id }) => id)).toEqual(['two', 'three']);
    } finally {
      useAicoBillingStore.setState(wallet);
      for (const id of ['one', 'two', 'three']) chat.removeQueuedMessage('mix', id);
    }
  });
  it('keeps only client-owned messages across reloads and removes them on transfer', () => {
    const chat = useChatStore.getState();
    const msg = {
      id: 'one',
      content: 'queued',
      createdAt: Date.now(),
      interruptMode: 'soft' as const,
    };
    const key = 'test-durable';
    chat.enqueueMessage(key, msg);
    expect(readQueue(key)).toMatchObject([msg]);
    chat.updateQueuedMessage(key, msg.id, { serverDelivery: 'server' });
    expect(readQueue(key)).toEqual([]);
    chat.updateQueuedMessage(key, msg.id, { serverDelivery: undefined });
    expect(readQueue(key)).toMatchObject([msg]);
    chat.removeQueuedMessage(key, msg.id);
    expect(readQueue(key)).toEqual([]);
  });
});
