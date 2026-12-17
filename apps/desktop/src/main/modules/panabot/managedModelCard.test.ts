import { describe, expect, it } from 'vitest';

import { formatManagedPanabotModel } from './managedModelCard';

describe('formatManagedPanabotModel', () => {
  it('restores missing version dots in model labels', () => {
    expect(
      formatManagedPanabotModel(
        {
          displayName: 'Anthropic · Claude Opus 5 5',
          id: 'claude-opus-5-5',
        },
        'anthropic',
      ).label,
    ).toBe('Anthropic · Claude Opus 5.5');

    expect(
      formatManagedPanabotModel(
        {
          displayName: 'Anthropic · Claude Fable 5 2',
          id: 'claude-fable-5-2',
        },
        'anthropic',
      ).label,
    ).toBe('Anthropic · Claude Fable 5.2');
  });

  it('falls back to raw id when displayName is blank', () => {
    expect(
      formatManagedPanabotModel(
        {
          displayName: '   ',
          id: 'claude-opus-5-5',
        },
        'anthropic',
      ).label,
    ).toBe('claude-opus-5-5');
  });
});
