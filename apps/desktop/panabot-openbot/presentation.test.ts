import { describe, expect, it, vi } from 'vitest';

import type { PanabotRun } from '../src/common/panabot/contracts';
import type { EmbeddedWorkspace } from './contract';
import {
  activityStatus,
  currentRun,
  runMessages,
  sendPrompt,
  visibleRunErrorDetail,
} from './presentation';

vi.mock('@openbot/ui/features/conversation/threads/thread-types', () => ({
  MAIN_THREAD_ID: 'main',
}));

const baseState = {
  organizationReasonLabels: {},
  reasonLabels: {
    PANABOT_COMPUTER_STOPPED: 'کنترل دسکتاپ پیش از پایان کار متوقف شد.',
    PANABOT_RUN_INTERRUPTED: 'این کار پیش از پایان متوقف شد.',
  },
} as unknown as EmbeddedWorkspace;

const makeRun = (overrides: Partial<PanabotRun>): PanabotRun =>
  ({
    botId: 'bot-1',
    createdAt: 1,
    id: 'run-1',
    prompt: 'test',
    status: 'failed',
    updatedAt: 1,
    ...overrides,
  }) as PanabotRun;

describe('visibleRunErrorDetail', () => {
  it('hides redundant PANABOT_* error codes when the reason already has a localized label', () => {
    expect(
      visibleRunErrorDetail(
        baseState,
        makeRun({
          errorDetail: 'Error: PANABOT_COMPUTER_STOPPED',
          reason: 'PANABOT_COMPUTER_STOPPED',
        }),
      ),
    ).toBeUndefined();

    expect(
      visibleRunErrorDetail(
        baseState,
        makeRun({
          errorDetail: 'PANABOT_COMPUTER_STOPPED',
          reason: 'PANABOT_COMPUTER_STOPPED',
        }),
      ),
    ).toBeUndefined();

    expect(
      visibleRunErrorDetail(
        baseState,
        makeRun({
          errorDetail: 'AbortError: The operation was aborted',
          reason: 'PANABOT_COMPUTER_STOPPED',
        }),
      ),
    ).toBeUndefined();
  });

  it('keeps genuine diagnostic details for opaque errors and shows unmapped reason codes', () => {
    expect(
      visibleRunErrorDetail(
        baseState,
        makeRun({
          errorDetail: 'HTTP 502 Bad Gateway',
          reason: 'PANABOT_RUN_INTERRUPTED',
        }),
      ),
    ).toBe('HTTP 502 Bad Gateway');

    expect(
      visibleRunErrorDetail(
        baseState,
        makeRun({
          errorDetail: 'ECONNRESET',
          reason: 'PANABOT_CUSTOM_UNKNOWN',
        }),
      ),
    ).toBe('PANABOT_CUSTOM_UNKNOWN · ECONNRESET');
  });
});

describe('conversation recovery', () => {
  const file = { createdAt: 1, id: 'image', name: 'photo.png', size: 42 };

  it('sends a localized request for files alone and preserves typed instructions', () => {
    expect(sendPrompt(' ', [file], 'Review files')).toBe('Review files');
    expect(sendPrompt(' Read ', [file], 'Review files')).toBe('Read');
    expect(sendPrompt(' ', [], 'Review files')).toBe('');
  });

  it('keeps sent files on the user message after the draft clears', () => {
    const run = makeRun({ attachmentIds: ['missing', file.id], result: 'ok', status: 'succeeded' });
    const [prompt, reply] = runMessages(run, undefined, new Map([[file.id, file]]));
    expect(prompt?.attachments).toEqual([
      expect.objectContaining({ id: file.id, name: file.name }),
    ]);
    expect(reply?.attachments).toBeUndefined();
  });

  it('keeps the running turn stoppable until the queued follow-up takes over', () => {
    const running = makeRun({ status: 'running' });
    const next = makeRun({ id: 'next', status: 'queued' });
    expect(currentRun([running, next])).toBe(running);
    expect(currentRun([{ ...running, status: 'cancelled' }, next])).toBe(next);
    expect(currentRun([running, { ...next, status: 'failed' }])).toBe(running);
  });
});

describe('composer activity', () => {
  it('keeps a status before acknowledgement and during a silent run', () => {
    expect(activityStatus(undefined, true, false)).toBe('sendingMessage');
    expect(activityStatus(undefined, true, true)).toBe('sendDelayed');
    const running = makeRun({ status: 'running' });
    expect(activityStatus(running, false, false)).toBe('processing');
    expect(activityStatus(running, false, true)).toBe('noProgress');
  });

  it('shows queued work and clears stale indicators when a run ends', () => {
    expect(activityStatus(makeRun({ status: 'queued' }), false, true)).toBe('queuedMessage');
    for (const status of ['failed', 'cancelled', 'succeeded', 'waiting_user'] as const)
      expect(activityStatus(makeRun({ status }), false, true)).toBeUndefined();
  });
});
