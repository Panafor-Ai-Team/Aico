import { describe, expect, it, vi } from 'vitest';

import { resolveRunSettings } from './runSettings';

vi.mock('@/server/services/aico/userMemoryGate', () => ({
  isUserMemoryEnabled: () => true,
}));

const makeRunFacts = (memory?: { effort?: string; enabled?: boolean }) =>
  ({
    userPreference: vi.fn().mockResolvedValue({}),
    userSettings: vi.fn().mockResolvedValue({ memory }),
  }) as any;

describe('resolveRunSettings', () => {
  it('propagates user memory effort when agent does not override it', async () => {
    const result = await resolveRunSettings({
      agentConfig: { chatConfig: {}, id: 'agt-1' } as any,
      runFacts: makeRunFacts({ effort: 'high', enabled: true }),
    });

    expect(result.globalMemoryEnabled).toBe(true);
    expect(result.memoryEffort).toBe('high');
  });

  it('prefers agent memory effort over user setting and defaults to medium', async () => {
    const overridden = await resolveRunSettings({
      agentConfig: { chatConfig: { memory: { effort: 'low' } }, id: 'agt-1' } as any,
      runFacts: makeRunFacts({ effort: 'high', enabled: true }),
    });
    expect(overridden.memoryEffort).toBe('low');

    const defaulted = await resolveRunSettings({
      agentConfig: { chatConfig: {}, id: 'agt-1' } as any,
      runFacts: makeRunFacts({ enabled: true }),
    });
    expect(defaulted.memoryEffort).toBe('medium');
  });

  it('omits memoryEffort when memory is disabled', async () => {
    const result = await resolveRunSettings({
      agentConfig: { chatConfig: {}, id: 'agt-1' } as any,
      runFacts: makeRunFacts({ effort: 'high', enabled: false }),
    });

    expect(result.globalMemoryEnabled).toBe(false);
    expect(result.memoryEffort).toBeUndefined();
  });
});
