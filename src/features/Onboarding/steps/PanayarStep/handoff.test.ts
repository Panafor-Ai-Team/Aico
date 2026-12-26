import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearPanayarHandoff,
  consumePanayarHandoff,
  peekPanayarHandoff,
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
  it('writes, peeks, and consumes a use_prompt handoff', () => {
    writePanayarHandoff({
      followUpTask: 'Draft campaign captions',
      mode: 'use_prompt',
      prompt: 'Write 3 short captions for my store.',
      savedConnections: ['Google Docs'],
    });

    const peeked = peekPanayarHandoff();
    expect(peeked?.mode).toBe('use_prompt');
    expect(peeked?.prompt).toBe('Write 3 short captions for my store.');
    expect(peeked?.savedConnections).toEqual(['Google Docs']);

    const consumed = consumePanayarHandoff();
    expect(consumed?.prompt).toBe('Write 3 short captions for my store.');
    expect(peekPanayarHandoff()).toBeNull();
  });

  it('writes and clears a find_panayar handoff', () => {
    writePanayarHandoff({ mode: 'find_panayar' });
    expect(peekPanayarHandoff()?.mode).toBe('find_panayar');

    clearPanayarHandoff();
    expect(peekPanayarHandoff()).toBeNull();
  });

  it('expires stale handoffs after TTL', () => {
    vi.useFakeTimers();
    writePanayarHandoff({ mode: 'find_panayar' });
    vi.advanceTimersByTime(16 * 60 * 1000);

    expect(peekPanayarHandoff()).toBeNull();
  });
});
