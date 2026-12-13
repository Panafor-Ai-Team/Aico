import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCacheScope } from '@/libs/swr/useCacheScope';

const identity = vi.hoisted(() => ({ scope: 'user-a:personal', trusted: true }));
vi.mock('@/libs/swr/useCacheScope', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isScopeTrusted: () => identity.trusted,
  getCacheScope: () => identity.scope,
}));
const PREFIX = 'lobechat:chat-message-queue:v1:';

describe('chat store — durable queue hydration', () => {
  beforeEach(() => {
    vi.resetModules();
    identity.scope = 'user-a:personal';
    identity.trusted = true;
    localStorage.clear();
  });

  it('isolates trusted identities and skips writes while identity is unresolved', async () => {
    const { useChatStore, hydrateClientQueues } = await import('./store');
    const msg = {
      id: 'a',
      content: 'private',
      createdAt: Date.now(),
      interruptMode: 'soft' as const,
    };
    useChatStore.getState().enqueueMessage('key', msg);
    identity.scope = 'user-b:personal';
    hydrateClientQueues();
    expect(useChatStore.getState().queuedMessages).toEqual({});
    identity.trusted = false;
    useChatStore.getState().enqueueMessage('unverified', msg);
    expect(localStorage.getItem(PREFIX + identity.scope + '|unverified')).toBeNull();
    identity.scope = 'user-a:personal';
    identity.trusted = true;
    hydrateClientQueues();
    expect(useChatStore.getState().queuedMessages).toMatchObject({ key: [msg] });
    expect(useChatStore.getState().queuedMessages.unverified).toBeUndefined();
  }, 60_000);

  it('restores persisted follow-ups on load, never auto-sends, and reset starts empty', async () => {
    localStorage.setItem(
      `${PREFIX}${getCacheScope()}|main_agt_tpc`,
      JSON.stringify([
        { content: 'queued before reload', createdAt: Date.now(), id: 'q1', interruptMode: 'soft' },
      ]),
    );

    const { useChatStore } = await import('./store');
    const state = useChatStore.getState();

    expect(state.queuedMessages['main_agt_tpc']).toEqual([
      expect.objectContaining({ content: 'queued before reload', id: 'q1' }),
    ]);
    // Restored entries wait for the user (send now / edit / delete) or for the
    // next successful turn to drain them — nothing is dispatched on load.
    expect(Object.keys(state.operations)).toHaveLength(0);

    // A reset (sign-out / account switch) must not resurrect the text; the
    // durable copy stays in storage for that user's next sign-in.
    state.reset();
    expect(useChatStore.getState().queuedMessages).toEqual({});
  }, 60_000);
});
