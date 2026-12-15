import { describe, expect, it, vi } from 'vitest';

import type { PanabotBot, PanabotModel, PanabotScope } from '~common/panabot/contracts';

import type { PanabotRepository } from './repository';
import { resolveAvailablePanabotModel } from './resolveAvailableModel';

const scope: PanabotScope = { organizationId: null, ownerKey: 'owner-1' };
const signal = new AbortController().signal;

const availableModels: PanabotModel[] = [
  { id: 'claude-sonnet-5', label: 'Claude Sonnet 5', provider: 'anthropic' },
  {
    id: 'glm-5.3-flash',
    label: 'GLM-5.3 Flash',
    provider: 'z-ai',
    reasoningEfforts: ['low', 'medium', 'high'],
  },
];

const makeBot = (overrides: Partial<PanabotBot> = {}): PanabotBot => ({
  archived: false,
  id: 'bot-1',
  instructions: 'Be helpful.',
  model: 'removed-model',
  name: 'Helper',
  revision: 3,
  ...overrides,
});

describe('resolveAvailablePanabotModel', () => {
  it('keeps an already-available model untouched', async () => {
    const execute = vi.fn();
    const resolved = await resolveAvailablePanabotModel({
      bot: makeBot({ model: 'claude-sonnet-5' }),
      listModels: async () => availableModels,
      repo: { execute } as unknown as PanabotRepository,
      requestedModelId: 'claude-sonnet-5',
      scope,
      signal,
    });

    expect(resolved).toBe('claude-sonnet-5');
    expect(execute).not.toHaveBeenCalled();
  });

  it('switches an unavailable model to the preferred available model and persists the repair', async () => {
    const execute = vi.fn();
    const resolved = await resolveAvailablePanabotModel({
      bot: makeBot({ model: 'removed-model', reasoningEffort: 'high' }),
      listModels: async () => availableModels,
      repo: { execute } as unknown as PanabotRepository,
      requestedModelId: 'removed-model',
      scope,
      signal,
    });

    expect(resolved).toBe('glm-5.3-flash');
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedRevision: 3,
        id: 'bot-1',
        model: 'glm-5.3-flash',
        reasoningEffort: 'high',
        type: 'saveBot',
      }),
    );
  });

  it('prefers the bot fallback model when it is available and clears unsupported reasoning effort', async () => {
    const execute = vi.fn();
    const resolved = await resolveAvailablePanabotModel({
      bot: makeBot({
        fallbackModel: 'claude-sonnet-5',
        model: 'removed-model',
        reasoningEffort: 'high',
      }),
      listModels: async () => availableModels,
      repo: { execute } as unknown as PanabotRepository,
      requestedModelId: 'removed-model',
      scope,
      signal,
    });

    expect(resolved).toBe('claude-sonnet-5');
    expect(execute).toHaveBeenCalledWith(
      expect.not.objectContaining({ reasoningEffort: expect.anything() }),
    );
  });

  it('returns the requested model unchanged when no models are available', async () => {
    const execute = vi.fn();
    const resolved = await resolveAvailablePanabotModel({
      bot: makeBot({ model: 'removed-model' }),
      listModels: async () => [],
      repo: { execute } as unknown as PanabotRepository,
      requestedModelId: 'removed-model',
      scope,
      signal,
    });

    expect(resolved).toBe('removed-model');
    expect(execute).not.toHaveBeenCalled();
  });
});
