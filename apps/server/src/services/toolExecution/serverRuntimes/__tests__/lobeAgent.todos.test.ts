import { describe, expect, it, vi } from 'vitest';

import type { ToolExecutionContext } from '../../types';

// A topic that never ran `createPlan` simply has no plan document; the todos
// tests exercise the message-history path the tool context supplies instead.
const mockFindPlanByTopic = vi.hoisted(() => vi.fn().mockResolvedValue(null));
const mockUpdatePlanMetadata = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock('../lobeAgentPlan', () => ({
  createServerPlanRuntimeService: () => ({
    createPlan: vi.fn(),
    findPlanById: vi.fn(),
    findPlanByTopic: mockFindPlanByTopic,
    updatePlan: vi.fn(),
    updatePlanMetadata: mockUpdatePlanMetadata,
  }),
}));

const { lobeAgentRuntime } = await import('../lobeAgent');

describe('lobeAgentRuntime todos', () => {
  const todoContext: ToolExecutionContext = {
    currentTodos: [
      { status: 'completed', text: 'env setup' },
      { status: 'todo', text: 'run case 1' },
      { status: 'todo', text: 'write report' },
    ],
    messageId: 'msg-1',
    serverDB: {} as any,
    toolManifestMap: {},
    topicId: 'topic-1',
    userId: 'user-1',
  };

  it('applies operations against ctx.currentTodos when no plan document exists', async () => {
    // Regression: the runtime used to drop `ctx` and resolve todos from the
    // plan document alone. With no document the list came back empty, every
    // index went out of bounds, and the agent got "No operations applied."
    // plus an empty list — which then overwrote the message-history copy.
    const runtime = lobeAgentRuntime.factory(todoContext);

    const result = await runtime.updateTodos(
      { operations: [{ index: 1, type: 'processing' }] },
      todoContext,
    );

    expect(result.content).not.toContain('No operations applied.');
    expect(result.state.todos.items).toHaveLength(3);
    expect(result.state.todos.items[1].status).toBe('processing');
  });

  it('appends to ctx.currentTodos instead of restarting the list', async () => {
    const runtime = lobeAgentRuntime.factory(todoContext);

    const result = await runtime.createTodos({ adds: ['publish report'] }, todoContext);

    expect(result.state.todos.items).toHaveLength(4);
    expect(result.state.todos.items[3].text).toBe('publish report');
  });

  it('forwards ctx.todoCallStreak so a todo-only loop gets paused', async () => {
    const loopingContext = { ...todoContext, todoCallStreak: 10 };
    const runtime = lobeAgentRuntime.factory(loopingContext);

    const result = await runtime.createTodos({ adds: ['publish report'] }, loopingContext);

    expect(result.success).toBe(false);
    expect(result.content).toContain('Todo tools paused');
  });
});
