import { describe, expect, it } from 'vitest';

import {
  computeDefaultEnabledOpenRouterModelIds,
  DEFAULT_AUTO_IMAGE_MODEL_ID,
  ensureOpenRouterModels,
  isDefaultAutoImageModelId,
  isManagedAutoModelId,
  MANAGED_AUTO_MODEL_ID,
  OPENROUTER_AUTO_MODEL_ID,
  pickDefaultAutoImageModel,
  pickPreferredDefaultOpenRouterModelId,
} from './openrouterDefaultModels';

describe('computeDefaultEnabledOpenRouterModelIds', () => {
  it('resets to CVC generation and exactly one OpenRouter embedding', () => {
    const enabled = computeDefaultEnabledOpenRouterModelIds([
      { id: 'openai/gpt-4o', type: 'chat' },
      { id: 'openai/gpt-4o-mini', type: 'chat' },
      { id: 'glm-5.3-flash', type: 'chat' },
      { id: 'openrouter/auto' },
      { id: 'openai/text-embedding-3-small', type: 'embedding' },
      { id: 'google/gemini-embedding-2', type: 'embedding' },
      { id: 'meta/muse-image', type: 'image' },
      { id: 'gpt-image-2', type: 'image' },
      { id: 'kling-video-v3', type: 'video' },
      { id: 'gpt-4o-transcribe', type: 'asr' },
    ]);
    expect(enabled).toEqual(
      new Set([
        'glm-5.3-flash',
        'google/gemini-embedding-2',
        'gpt-image-2',
        'kling-video-v3',
        'gpt-4o-transcribe',
      ]),
    );
  });
});

describe('pickPreferredDefaultOpenRouterModelId', () => {
  it('never falls back to another gateway or a retired alias', () => {
    expect(
      pickPreferredDefaultOpenRouterModelId(['openai/gpt-4o', OPENROUTER_AUTO_MODEL_ID]),
    ).toBeNull();
    expect(pickPreferredDefaultOpenRouterModelId(['aico/auto', 'other', 'glm-5.3-flash'])).toBe(
      'glm-5.3-flash',
    );
    expect(pickPreferredDefaultOpenRouterModelId(['claude-sonnet-5'])).toBe('claude-sonnet-5');
  });
});

describe('ensureOpenRouterModels', () => {
  it('injects every extra card missing from the snapshot', () => {
    const result = ensureOpenRouterModels(
      [{ id: 'openai/gpt-4o' }],
      [{ id: 'openai/text-embedding-3-small' }, { id: 'openai/gpt-4o' }],
    );
    expect(result.map((m) => m.id)).toEqual(['openai/text-embedding-3-small', 'openai/gpt-4o']);
  });

  it('is a no-op when every extra card already exists', () => {
    const models = [{ id: 'openai/gpt-4o' }, { id: 'openai/text-embedding-3-small' }];
    const result = ensureOpenRouterModels(models, [{ id: 'openai/text-embedding-3-small' }]);
    expect(result).toBe(models);
  });
});

describe('isDefaultAutoImageModelId', () => {
  it('matches the pinned default image model and its synthesized :image sibling', () => {
    expect(isDefaultAutoImageModelId(DEFAULT_AUTO_IMAGE_MODEL_ID)).toBe(true);
    expect(isDefaultAutoImageModelId(`${DEFAULT_AUTO_IMAGE_MODEL_ID}:image`)).toBe(true);
    expect(isDefaultAutoImageModelId('openai/gpt-image-2')).toBe(true);
    expect(isDefaultAutoImageModelId('google/gemini-2.5-flash-image:image')).toBe(false);
  });

  it('enables the pinned default image model out of the box', () => {
    const enabled = computeDefaultEnabledOpenRouterModelIds([
      { id: OPENROUTER_AUTO_MODEL_ID, type: 'chat' },
      { id: DEFAULT_AUTO_IMAGE_MODEL_ID, type: 'image' },
    ]);

    expect(enabled.has(DEFAULT_AUTO_IMAGE_MODEL_ID)).toBe(true);
  });
});

describe('default auto image model', () => {
  it('uses GPT Image 2 without an OpenRouter fallback', () => {
    expect(DEFAULT_AUTO_IMAGE_MODEL_ID).toBe('gpt-image-2');
    expect(isDefaultAutoImageModelId('meta/muse-image')).toBe(false);
  });

  it('picks by preference order, not by list order', () => {
    const ids = ['meta/muse-image', 'gpt-image-2'];
    expect(pickDefaultAutoImageModel(ids, (id) => id)).toBe('gpt-image-2');
    expect(pickDefaultAutoImageModel(['meta/muse-image:image'], (id) => id)).toBeUndefined();
    expect(pickDefaultAutoImageModel(['some/other'], (id) => id)).toBeUndefined();
  });

  it('picks OpenRouter vendor-prefixed openai/gpt-image-2 as the product default', () => {
    expect(pickDefaultAutoImageModel(['meta/muse-image', 'openai/gpt-image-2'], (id) => id)).toBe(
      'openai/gpt-image-2',
    );
  });
});

describe('isManagedAutoModelId', () => {
  it.each([
    OPENROUTER_AUTO_MODEL_ID,
    MANAGED_AUTO_MODEL_ID,
    'cheapvibecode/auto',
    'aico/auto',
    'OpenRouter/AUTO',
    '  openrouter/auto ',
    'auto',
  ])('accepts %s', (id) => {
    expect(isManagedAutoModelId(id)).toBe(true);
  });

  it.each([
    'openai/gpt-4o',
    'openrouter/autopilot',
    'someoneelse/auto',
    'auto/openrouter',
    '',
    null,
    undefined,
  ])('rejects %s', (id) => {
    expect(isManagedAutoModelId(id)).toBe(false);
  });

  it('recognizes the historical id stored in old agent configs', () => {
    expect(MANAGED_AUTO_MODEL_ID).toBe('openrouter/auto');
  });
});

describe('a gateway catalog with no vendor prefixes', () => {
  // Shape of CheapVibeCode's live /v1/models: bare ids, no releasedAt.
  const cvcCatalog = [
    { id: 'claude-opus-5' },
    { id: 'gpt-6-astra' },
    { id: 'gemini-3.8-flash' },
    { id: 'glm-5.3-flash' },
    { id: 'deepseek-v4.1-flash' },
    { id: 'grok-4.6' },
  ];

  it('enables every chat model, because the per-family trim has nothing to rank on', () => {
    const enabled = computeDefaultEnabledOpenRouterModelIds(cvcCatalog);

    // Before this branch existed the trim bucketed nothing and the picker showed
    // only the pins — an effectively empty model list for every user.
    for (const model of cvcCatalog) {
      expect(enabled.has(model.id)).toBe(true);
    }
    expect(enabled.has(OPENROUTER_AUTO_MODEL_ID)).toBe(false);
  });

  it('excludes a stale vendor-prefixed catalog', () => {
    const enabled = computeDefaultEnabledOpenRouterModelIds([
      { id: 'openai/gpt-4o' },
      { id: 'anthropic/claude-opus-5' },
      { id: 'some-vendor/tiny-experiment' },
    ]);

    expect(enabled.size).toBe(0);
  });
});
