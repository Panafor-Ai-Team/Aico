import { expect, it, vi } from 'vitest';

import { messageService } from '@/services/message';
import type { ChatStore } from '@/store/chat/store';

import { PluginPublicApiActionImpl } from './publicApi';

vi.mock('@/services/message', () => ({ messageService: { assertToolDispatch: vi.fn() } }));
it('blocks a persisted gateway call before either executor when access was revoked', async () => {
  vi.mocked(messageService.assertToolDispatch).mockRejectedValue(
    new Error('Execution environment is no longer enabled'),
  );
  const invokeMCPTypePlugin = vi.fn();
  const invokeBuiltinTool = vi.fn();
  const optimisticUpdateToolMessage = vi.fn(async () => {});
  const store = {
    dbMessagesMap: { topic: [{ id: 'tool1', agentId: 'agent', topicId: 'topic' }] },
    invokeMCPTypePlugin,
    invokeBuiltinTool,
    messageOperationMap: { tool1: 'op1' },
    optimisticUpdateToolMessage,
  } as unknown as ChatStore;
  const actions = new PluginPublicApiActionImpl(vi.fn(), () => store);
  // A dispatch refusal is a failed tool result, not a thrown TRPCClientError:
  // the server path returns the same refusal as TOOL_DISPATCH_REFUSED content.
  await expect(
    actions.internal_invokeDifferentTypePlugin('tool1', {
      id: 'call1',
      identifier: 'tool',
      apiName: 'run',
      arguments: '{}',
      type: 'builtin',
    }),
  ).resolves.toEqual({
    content: 'Execution environment is no longer enabled',
    error: { message: 'Execution environment is no longer enabled', type: 'ToolExecutionError' },
    success: false,
  });
  expect(invokeMCPTypePlugin).not.toHaveBeenCalled();
  expect(invokeBuiltinTool).not.toHaveBeenCalled();
  expect(optimisticUpdateToolMessage).toHaveBeenCalledWith(
    'tool1',
    {
      content: 'Execution environment is no longer enabled',
      pluginError: {
        message: 'Execution environment is no longer enabled',
        type: 'ToolExecutionError',
      },
    },
    { operationId: 'op1' },
  );
});
