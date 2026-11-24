import { expect, it, vi } from 'vitest';

import { ClaudeAgentSdkSession } from './claudeAgentSdkSession';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({ query }));

it('rejects a stalled SDK turn when inactivity closes its iterator', async () => {
  vi.useFakeTimers();
  vi.stubEnv('LOBE_CLAUDE_CODE_SDK_INACTIVITY_TIMEOUT_MS', '500');
  try {
    const started = Promise.withResolvers<void>();
    const stopped = Promise.withResolvers<void>();
    query.mockImplementation(() => ({
      close: () => stopped.resolve(),
      [Symbol.asyncIterator]: () => ({
        async next() {
          started.resolve();
          await stopped.promise;
          throw new Error('aborted');
        },
      }),
    }));
    const onRuntimeStatus = vi.fn();
    const session = new ClaudeAgentSdkSession({
      args: [],
      commandPath: 'claude',
      cwd: '.',
      env: process.env,
      operationId: 'op',
      sessionId: 's',
      onEvents: vi.fn(),
      onRawMessage: vi.fn(),
      onRuntimeStatus,
      onSessionId: vi.fn(),
      onStderr: vi.fn(),
      stdinPayload: JSON.stringify({ type: 'user', message: { role: 'user', content: 'hello' } }),
    });
    const result = expect(session.run()).rejects.toThrow('no messages for 500ms');
    await started.promise;
    await vi.advanceTimersByTimeAsync(500);
    await result;
    expect(onRuntimeStatus).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'error' }));
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});
