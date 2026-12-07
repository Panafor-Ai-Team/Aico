import { describe, expect, it, vi } from 'vitest';

import type { PanabotRun } from '../src/common/panabot/contracts';
import type { EmbeddedWorkspace } from './contract';
import { visibleRunErrorDetail } from './presentation';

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
