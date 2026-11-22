import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useThinkingLevel } from './useThinkingLevel';

interface TestAgentState {
  reasoningEffort?: string;
  updateAgentChatConfigById: (agentId: string, config: Record<string, unknown>) => Promise<void>;
}

const testState = vi.hoisted(() => ({
  agentState: {
    reasoningEffort: undefined,
    updateAgentChatConfigById: vi.fn(),
  } as TestAgentState,
  extendParams: ['reasoningEffort'] as string[] | undefined,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/store/agent', () => ({
  useAgentStore: (selector: (state: TestAgentState) => unknown) => selector(testState.agentState),
}));

vi.mock('@/store/agent/selectors', () => ({
  chatConfigByIdSelectors: {
    getChatConfigById: () => (state: TestAgentState) => state,
  },
}));

vi.mock('@/store/aiInfra', () => ({
  aiModelSelectors: {
    modelExtendParams: () => (state: { extendParams?: string[] }) => state.extendParams,
  },
  useAiInfraStore: (selector: (state: { extendParams?: string[] }) => unknown) =>
    selector({ extendParams: testState.extendParams }),
}));

describe('useThinkingLevel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    testState.agentState = {
      reasoningEffort: undefined,
      updateAgentChatConfigById: vi.fn(),
    };
    testState.extendParams = ['reasoningEffort'];
  });

  it('is unsupported when the model does not expose reasoning effort', () => {
    testState.extendParams = ['thinking'];

    const { result } = renderHook(() => useThinkingLevel('agent-1', 'model', 'provider'));

    expect(result.current.supported).toBe(false);
  });

  it('is unsupported without an agent id', () => {
    const { result } = renderHook(() => useThinkingLevel('', 'model', 'provider'));

    expect(result.current.supported).toBe(false);
  });

  it('returns the stored level', () => {
    testState.agentState.reasoningEffort = 'low';

    const { result } = renderHook(() => useThinkingLevel('agent-1', 'model', 'provider'));

    expect(result.current.value).toBe('low');
  });

  it('falls back to medium when no level is stored', () => {
    const { result } = renderHook(() => useThinkingLevel('agent-1', 'model', 'provider'));

    expect(result.current.value).toBe('medium');
  });

  it('writes the picked level into the agent chat config', () => {
    const { result } = renderHook(() => useThinkingLevel('agent-1', 'model', 'provider'));

    act(() => result.current.setValue('high'));

    expect(testState.agentState.updateAgentChatConfigById).toHaveBeenCalledWith('agent-1', {
      reasoningEffort: 'high',
    });
  });

  it('ignores levels the model does not accept', () => {
    const { result } = renderHook(() => useThinkingLevel('agent-1', 'model', 'provider'));

    act(() => result.current.setValue('max'));

    expect(testState.agentState.updateAgentChatConfigById).not.toHaveBeenCalled();
  });
});
