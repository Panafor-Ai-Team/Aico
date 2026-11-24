import { describe, expect, it, vi } from 'vitest';

import { ModelProvider } from '../../const/modelProvider';
import { loadModels, LOBE_DEFAULT_MODEL_LIST } from '../index';

describe('loadModels', () => {
  it('returns the static model list by default', async () => {
    await expect(loadModels()).resolves.toBe(LOBE_DEFAULT_MODEL_LIST);
  });

  it('overrides provider models with injected async loaders', async () => {
    const loader = vi.fn().mockResolvedValue([
      {
        enabled: true,
        id: 'injected-lobehub-model',
        type: 'chat',
      },
    ]);

    const models = await loadModels({
      providerLoaders: {
        [ModelProvider.LobeHub]: loader,
      },
    });

    expect(loader).toHaveBeenCalledTimes(1);
    expect(models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          enabled: true,
          id: 'injected-lobehub-model',
          providerId: ModelProvider.LobeHub,
          source: 'builtin',
          type: 'chat',
        }),
      ]),
    );
  });

  it('ignores undefined provider loaders', async () => {
    await expect(
      loadModels({
        providerLoaders: {
          [ModelProvider.LobeHub]: undefined,
        },
      }),
    ).resolves.toBe(LOBE_DEFAULT_MODEL_LIST);
  });

  it('propagates injected loader errors without falling back to static models', async () => {
    const loader = vi.fn().mockRejectedValue(new Error('model config missing'));

    await expect(
      loadModels({
        providerLoaders: {
          [ModelProvider.LobeHub]: loader,
        },
      }),
    ).rejects.toThrow('model config missing');
  });
});

describe('knowledgeCutoff backfill', () => {
  it('fills knowledgeCutoff from the canonical map for builtin models', () => {
    const fable = LOBE_DEFAULT_MODEL_LIST.find(
      (m) => m.providerId === 'anthropic' && m.id === 'claude-fable-5',
    );
    expect(fable?.knowledgeCutoff).toBe('2026-01');

    const opus = LOBE_DEFAULT_MODEL_LIST.find(
      (m) => m.providerId === 'anthropic' && m.id === 'claude-opus-4-8',
    );
    expect(opus?.knowledgeCutoff).toBe('2026-01');

    // aggregator spelling of the same model gets the same cutoff
    const bedrockOpus = LOBE_DEFAULT_MODEL_LIST.find(
      (m) => m.providerId === 'bedrock' && m.id === 'global.anthropic.claude-opus-4-7',
    );
    expect(bedrockOpus?.knowledgeCutoff).toBe('2026-01');

    const vertexGemini3Pro = LOBE_DEFAULT_MODEL_LIST.find(
      (m) => m.providerId === 'vertexai' && m.id === 'gemini-3-pro-preview',
    );
    expect(vertexGemini3Pro?.knowledgeCutoff).toBe('2025-01');
  });

  it('keeps an explicit knowledgeCutoff over the map value', async () => {
    const loader = vi.fn().mockResolvedValue([
      { enabled: true, id: 'gpt-5', knowledgeCutoff: '2020-01', type: 'chat' },
      { enabled: true, id: 'gpt-5-mini', type: 'chat' },
    ]);

    const models = await loadModels({
      providerLoaders: { [ModelProvider.LobeHub]: loader },
    });

    const lobehubModels = models.filter((m) => m.providerId === ModelProvider.LobeHub);
    expect(lobehubModels.find((m) => m.id === 'gpt-5')?.knowledgeCutoff).toBe('2020-01');
    expect(lobehubModels.find((m) => m.id === 'gpt-5-mini')?.knowledgeCutoff).toBe('2024-05');
  });
});

describe('ChatGPT subscription models', () => {
  it('advertises reasoning replay support', () => {
    const models = LOBE_DEFAULT_MODEL_LIST.filter(
      (model) => model.providerId === ModelProvider.ChatGPT,
    );

    expect(models).toHaveLength(4);
    expect(
      models.every((model) => model.settings?.extendParams?.includes('preserveThinking')),
    ).toBe(true);
  });
});

describe('OpenAI audio models', () => {
  it('advertises native audio support for gpt-audio', () => {
    const gptAudio = LOBE_DEFAULT_MODEL_LIST.find(
      (model) => model.providerId === ModelProvider.OpenAI && model.id === 'gpt-audio',
    );

    expect(gptAudio?.abilities.audio).toBe(true);
  });
});

describe('Moonshot models', () => {
  it('advertises Kimi K3 reasoning effort controls', () => {
    const kimiK3 = LOBE_DEFAULT_MODEL_LIST.find(
      (model) => model.providerId === ModelProvider.Moonshot && model.id === 'kimi-k3',
    );

    expect(kimiK3?.settings?.extendParams).toContain('kimiK3ReasoningEffort');
  });
});

describe('Hunyuan models', () => {
  it('registers Hy3 with agent capabilities', () => {
    const hy3 = LOBE_DEFAULT_MODEL_LIST.find(
      (model) => model.providerId === ModelProvider.Hunyuan && model.id === 'hy3',
    );

    expect(hy3).toEqual(
      expect.objectContaining({
        abilities: expect.objectContaining({
          functionCall: true,
          reasoning: true,
          structuredOutput: true,
        }),
        contextWindowTokens: 256_000,
        enabled: true,
        maxOutput: 128_000,
        settings: {
          extendParams: ['hy3ReasoningEffort'],
        },
        type: 'chat',
      }),
    );
  });
});

describe('MiniMax video models', () => {
  it('registers MiniMax-H3 with the official v2 parameter limits', () => {
    const h3 = LOBE_DEFAULT_MODEL_LIST.find(
      (model) => model.providerId === ModelProvider.Minimax && model.id === 'MiniMax-H3',
    );

    expect(h3).toEqual(
      expect.objectContaining({
        enabled: true,
        parameters: expect.objectContaining({
          aspectRatio: expect.objectContaining({ default: '16:9' }),
          duration: expect.objectContaining({ max: 15, min: 4 }),
          imageUrls: expect.objectContaining({ maxCount: 7 }),
          resolution: expect.objectContaining({ default: '768P', enum: ['768P', '2K'] }),
        }),
        releasedAt: '2026-07-31',
        type: 'video',
      }),
    );
  });

  it('keeps the combined MiniMax-H3 reference capacity within the v2 limit of 9', () => {
    const h3 = LOBE_DEFAULT_MODEL_LIST.find(
      (model) => model.providerId === ModelProvider.Minimax && model.id === 'MiniMax-H3',
    );

    const parameters = (h3?.parameters ?? {}) as {
      endImageUrl?: unknown;
      imageUrl?: unknown;
      imageUrls?: { maxCount?: number };
    };

    // The first-frame (imageUrl), reference-list (imageUrls), and last-frame
    // (endImageUrl) slots all normalize into a single reference pool that the
    // runtime caps at 9. The combined upload capacity must stay within that
    // limit so the UI can never assemble a payload createVideo would reject.
    const firstFrameSlots = parameters.imageUrl === undefined ? 0 : 1;
    const lastFrameSlots = parameters.endImageUrl === undefined ? 0 : 1;
    const referenceSlots = parameters.imageUrls?.maxCount ?? 0;

    expect(firstFrameSlots + referenceSlots + lastFrameSlots).toBeLessThanOrEqual(9);
  });
});

describe('Google rolling model aliases', () => {
  it('tracks the current Flash and Flash-Lite model versions', () => {
    const googleModels = LOBE_DEFAULT_MODEL_LIST.filter((model) => model.providerId === 'google');
    const flashLatest = googleModels.find((model) => model.id === 'gemini-flash-latest');
    const flashLiteLatest = googleModels.find((model) => model.id === 'gemini-flash-lite-latest');
    const flashLite = googleModels.find((model) => model.id === 'gemini-3.5-flash-lite');

    expect(flashLatest).toEqual(
      expect.objectContaining({
        description: 'Points to gemini-3.7-flash',
        knowledgeCutoff: '2026-03',
      }),
    );
    expect(flashLatest?.settings?.disabledParams).toEqual(['temperature', 'top_p']);

    expect(flashLiteLatest).toEqual(
      expect.objectContaining({
        description: 'Points to gemini-3.5-flash-lite',
        knowledgeCutoff: '2026-03',
      }),
    );
    expect(flashLiteLatest?.pricing).toEqual(flashLite?.pricing);
    expect(flashLiteLatest?.settings?.disabledParams).toEqual(['temperature', 'top_p']);
  });
});

describe('Google Gemini 3.1 Flash Image models', () => {
  it('registers stable IDs without removing the preview compatibility cards', () => {
    const googleModels = LOBE_DEFAULT_MODEL_LIST.filter(
      (model) => model.providerId === ModelProvider.Google,
    );
    const stableImageModel = googleModels.find(
      (model) => model.id === 'gemini-3.1-flash-image:image',
    );

    expect(googleModels).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          enabled: true,
          id: 'gemini-3.1-flash-image',
          releasedAt: '2026-05-28',
          type: 'chat',
        }),
        expect.objectContaining({
          enabled: true,
          id: 'gemini-3.1-flash-image:image',
          releasedAt: '2026-05-28',
          type: 'image',
        }),
        expect.objectContaining({
          enabled: false,
          id: 'gemini-3.1-flash-image-preview',
          releasedAt: '2026-02-26',
          type: 'chat',
        }),
        expect.objectContaining({
          enabled: true,
          id: 'gemini-3.1-flash-image-preview:image',
          releasedAt: '2026-02-26',
          type: 'image',
        }),
      ]),
    );
    expect(stableImageModel?.pricing?.units).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'textInput', rate: 0.5 }),
        expect.objectContaining({ name: 'imageInput', rate: 0.5 }),
        expect.objectContaining({ name: 'textOutput', rate: 3 }),
        expect.objectContaining({ name: 'imageOutput', rate: 60 }),
      ]),
    );
  });
});

describe('provider catalog consistency', () => {
  const card = (provider: string, id: string) =>
    LOBE_DEFAULT_MODEL_LIST.find((m) => m.providerId === provider && m.id === id);
  it('keeps the existing Google alias and dedicated image model rates', () => {
    expect(card('google', 'gemini-pro-latest')?.pricing?.units).toMatchObject([
      { name: 'textInput_cacheRead', tiers: [{ rate: 0.31 }, { rate: 0.625 }] },
      { name: 'textInput', tiers: [{ rate: 1.25 }, { rate: 2.5 }] },
      { name: 'textOutput', tiers: [{ rate: 10 }, { rate: 15 }] },
    ]);
    expect(card('google', 'gemini-3.1-flash-image-preview:image')?.pricing).toMatchObject({
      approximatePricePerImage: 0.067,
      units: [
        { name: 'imageOutput', rate: 60 },
        { name: 'textInput', rate: 0.25 },
        { name: 'textOutput', rate: 1.5 },
      ],
    });
  });
  it.each([
    ['doubao-seedance-2-0-260128', 37],
    ['doubao-seedance-2-0-fast-260128', 46],
  ] as const)('keeps the existing fixed CNY rate for %s', (id, rate) => {
    expect(card('volcengine', id)?.pricing).toEqual({
      currency: 'CNY',
      units: [{ name: 'videoGeneration', rate, strategy: 'fixed', unit: 'millionTokens' }],
    });
  });
  it('publishes API model identifiers for Scout and Phi vision', () => {
    expect(card('github', 'meta/Llama-4-Scout-17B-16E-Instruct')).toBeDefined();
    expect(card('higress', 'Phi-3.5-vision-instruct')).toBeDefined();
  });
  it('uses colon-delimited square aspect ratios for Seedance Pro', () => {
    const cards = LOBE_DEFAULT_MODEL_LIST.filter(
      (m) => m.providerId === 'volcengine' && m.id.includes('seedance-1-0-pro'),
    );
    expect(cards.length).toBeGreaterThanOrEqual(2);
    for (const model of cards) expect(model.parameters?.aspectRatio?.enum).toContain('1:1');
  });
});
