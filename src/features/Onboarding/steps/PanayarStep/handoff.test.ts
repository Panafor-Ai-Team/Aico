import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearPanayarHandoff,
  clearPanayarOnboardingTopicId,
  consumePanayarHandoff,
  peekPanayarHandoff,
  peekPanayarOnboardingTopicId,
  writePanayarHandoff,
} from './handoff';

beforeEach(() => {
  sessionStorage.clear();
  vi.useRealTimers();
});

afterEach(() => {
  sessionStorage.clear();
  vi.useRealTimers();
});

describe('Panayar handoff storage', () => {
  it('writes, peeks, and consumes a use_prompt handoff while preserving inboxTopicId for sidebar clicks', () => {
    writePanayarHandoff({
      followUpTask: 'Draft campaign captions',
      inboxTopicId: 'topic-onb-1',
      mode: 'use_prompt',
      prompt: 'Write 3 short captions for my store.',
    });

    const peeked = peekPanayarHandoff();
    expect(peeked?.mode).toBe('use_prompt');
    expect(peeked?.prompt).toBe('Write 3 short captions for my store.');
    expect(peeked?.inboxTopicId).toBe('topic-onb-1');
    expect(peekPanayarOnboardingTopicId()).toBe('topic-onb-1');

    const consumed = consumePanayarHandoff();
    expect(consumed?.prompt).toBe('Write 3 short captions for my store.');
    expect(peekPanayarHandoff()).toBeNull();
    // Onboarding topic id remains available until the user opens Panayar in the sidebar.
    expect(peekPanayarOnboardingTopicId()).toBe('topic-onb-1');

    clearPanayarOnboardingTopicId();
    expect(peekPanayarOnboardingTopicId()).toBeUndefined();
  });

  it('writes and clears a find_panayar handoff', () => {
    writePanayarHandoff({ inboxTopicId: 'topic-onb-2', mode: 'find_panayar' });
    expect(peekPanayarHandoff()?.mode).toBe('find_panayar');
    expect(peekPanayarHandoff()?.inboxTopicId).toBe('topic-onb-2');

    clearPanayarHandoff();
    expect(peekPanayarHandoff()).toBeNull();
  });

  it('expires stale handoffs and topic ids after TTL', () => {
    vi.useFakeTimers();
    writePanayarHandoff({ inboxTopicId: 'topic-stale', mode: 'find_panayar' });
    vi.advanceTimersByTime(16 * 60 * 1000);

    expect(peekPanayarHandoff()).toBeNull();
    expect(peekPanayarOnboardingTopicId()).toBeUndefined();
  });
});
