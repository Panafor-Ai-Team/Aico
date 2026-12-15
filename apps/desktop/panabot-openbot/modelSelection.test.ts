import { describe, expect, it } from 'vitest';

import type { PanabotModel } from '../src/common/panabot/contracts';
import { pickAvailableModel, resolveAvailableModelSelection } from './modelSelection';

const models: PanabotModel[] = [
  { id: 'claude-sonnet-5', label: 'Claude Sonnet 5', provider: 'anthropic' },
  {
    id: 'glm-5.3-flash',
    label: 'GLM-5.3 Flash',
    provider: 'z-ai',
    reasoningEfforts: ['low', 'medium', 'high'],
  },
];

describe('panabot modelSelection', () => {
  it('prefers the default managed model when available, otherwise falls back to the first model', () => {
    expect(pickAvailableModel(models)?.id).toBe('glm-5.3-flash');
    expect(pickAvailableModel([models[0]])?.id).toBe('claude-sonnet-5');
    expect(pickAvailableModel([])).toBeUndefined();
  });

  it('automatically switches an unavailable or removed model to an available one', () => {
    expect(
      resolveAvailableModelSelection({ model: 'removed-model', reasoningEffort: 'high' }, models),
    ).toEqual({
      model: 'glm-5.3-flash',
      reasoningEffort: 'high',
    });

    expect(
      resolveAvailableModelSelection({ model: 'removed-model', reasoningEffort: 'high' }, [
        models[0],
      ]),
    ).toEqual({
      model: 'claude-sonnet-5',
      reasoningEffort: undefined,
    });
  });

  it('keeps an already-available model selection untouched', () => {
    const current = { model: 'claude-sonnet-5' };
    expect(resolveAvailableModelSelection(current, models)).toBe(current);
  });
});
