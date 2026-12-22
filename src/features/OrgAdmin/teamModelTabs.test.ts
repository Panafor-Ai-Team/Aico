import { OPENROUTER_AUTO_MODEL_ID } from '@lobechat/business-const';
import { describe, expect, it } from 'vitest';

import {
  buildTeamModelTabs,
  collectEnableAllModelIds,
  formatCoefficientLabel,
  getTeamCatalog,
  getTeamModelCost,
  isAlwaysOnTeamModel,
} from './teamModelTabs';

describe('buildTeamModelTabs', () => {
  it('keeps developer groups intact across team switches and uses the Panaken rate', async () => {
    const catalog = await getTeamCatalog(async () => [
      { company: 'Anthropic', id: 'sonnet' },
      { company: 'OpenAI', id: 'gpt' },
      {
        company: 'Anthropic',
        id: 'opus',
        pricing: {
          creditsPerUsd: 20_000_000,
          units: [{ name: 'textInput', rate: 0.3, strategy: 'fixed', unit: 'millionTokens' }],
        },
      },
    ]);
    const [tab] = buildTeamModelTabs(catalog, (id) => id !== 'opus');
    expect(tab.items.map((model) => model.id)).toEqual(['sonnet', 'opus', 'gpt']);
    expect(getTeamModelCost(tab.items[1])).toEqual({ coefficient: '6×', kind: 'chat-single' });
    for (const locale of ['en-US', 'fa-IR']) {
      expect(getTeamModelCost(tab.items[1], locale)).toEqual({
        coefficient: '×6',
        kind: 'chat-single',
      });
    }
  });

  it('orders tabs all → chat → image → video, then other types', () => {
    const tabs = buildTeamModelTabs([
      { id: 'v1', type: 'video' },
      { id: 'tts1', type: 'tts' },
      { id: 'i1', type: 'image' },
      { id: 'c1', type: 'chat' },
    ]);

    expect(tabs.map((tab) => tab.type)).toEqual(['all', 'chat', 'image', 'video', 'tts']);
    expect(tabs[0].items.map((model) => model.id).sort()).toEqual(['c1', 'i1', 'tts1', 'v1']);
  });

  it('puts untyped models in the chat tab', () => {
    const tabs = buildTeamModelTabs([
      { id: 'a' },
      { id: 'b', type: null },
      { id: 'c', type: 'chat' },
    ]);

    expect(tabs).toHaveLength(1);
    expect(tabs[0].items.map((model) => model.id)).toEqual(['a', 'b', 'c']);
  });

  it('skips the all tab when the catalog has a single type', () => {
    const tabs = buildTeamModelTabs([
      { id: 'a', type: 'chat' },
      { id: 'b', type: 'chat' },
    ]);

    expect(tabs.map((tab) => tab.type)).toEqual(['chat']);
  });

  it('returns no tabs for an empty catalog', () => {
    expect(buildTeamModelTabs([])).toEqual([]);
  });

  it('sorts enabled models before disabled ones in every tab', () => {
    const models = [
      { id: 'c-off', type: 'chat' },
      { id: 'c-on', type: 'chat' },
      { id: 'i-off', type: 'image' },
      { id: 'i-on', type: 'image' },
    ];
    const isEnabled = (id: string) => id.endsWith('-on');

    const tabs = buildTeamModelTabs(models, isEnabled);

    expect(tabs.find((tab) => tab.type === 'chat')?.items.map((model) => model.id)).toEqual([
      'c-on',
      'c-off',
    ]);
    expect(tabs.find((tab) => tab.type === 'image')?.items.map((model) => model.id)).toEqual([
      'i-on',
      'i-off',
    ]);
    expect(tabs.find((tab) => tab.type === 'all')?.items.map((model) => model.id)).toEqual([
      'c-on',
      'i-on',
      'c-off',
      'i-off',
    ]);
  });

  it('keeps catalog order when no enabled predicate is given', () => {
    const tabs = buildTeamModelTabs([
      { id: 'b', type: 'chat' },
      { id: 'a', type: 'chat' },
    ]);

    expect(tabs[0].items.map((model) => model.id)).toEqual(['b', 'a']);
  });

  it('shows embedding infra only in the all tab, with no type tab', () => {
    const tabs = buildTeamModelTabs([
      { id: 'c1', type: 'chat' },
      { id: 'google/gemini-embedding-2', type: 'embedding' },
      { id: 'openai/text-embedding-3-small', type: 'embedding' },
    ]);

    expect(tabs.map((tab) => tab.type)).toEqual(['all', 'chat']);
    expect(tabs[0].items.map((model) => model.id)).toEqual(['c1', 'google/gemini-embedding-2']);
  });
});

describe('collectEnableAllModelIds', () => {
  it('collects every id once, in catalog order', () => {
    const tabs = buildTeamModelTabs(
      [
        { id: 'c-off', type: 'chat' },
        { id: 'i-off', type: 'image' },
      ],
      () => false,
    );

    expect(collectEnableAllModelIds(tabs)).toEqual(['c-off', 'i-off']);
  });

  it('returns an empty list when there are no tabs', () => {
    expect(collectEnableAllModelIds([])).toEqual([]);
  });

  it('omits stale Auto rows from all tabs and keeps embeddings out of team grants', () => {
    const tabs = buildTeamModelTabs([
      { id: OPENROUTER_AUTO_MODEL_ID, type: 'chat' },
      { id: 'aico/auto', type: 'chat' },
      { id: 'c1', type: 'chat' },
      { id: 'google/gemini-embedding-2', type: 'embedding' },
    ]);

    expect(tabs.map((tab) => tab.items.map((model) => model.id))).toEqual([
      ['c1', 'google/gemini-embedding-2'],
      ['c1'],
    ]);
    expect(collectEnableAllModelIds(tabs)).toEqual(['c1']);
  });
});

describe('getTeamModelCost', () => {
  it('shows one coefficient when chat input equals output', () => {
    const cost = getTeamModelCost({
      id: 'm1',
      pricing: {
        currency: 'USD',
        units: [
          { name: 'textInput', rate: 0.16, strategy: 'fixed', unit: 'millionTokens' },
          { name: 'textOutput', rate: 0.16, strategy: 'fixed', unit: 'millionTokens' },
        ],
      },
      type: 'chat',
    });

    expect(cost).toEqual({ coefficient: '4×', kind: 'chat-single' });
  });

  it('shows input/output coefficients separately when they differ', () => {
    const cost = getTeamModelCost({
      id: 'm2',
      pricing: {
        currency: 'USD',
        units: [
          { name: 'textInput', rate: 0.04, strategy: 'fixed', unit: 'millionTokens' },
          { name: 'textOutput', rate: 0.16, strategy: 'fixed', unit: 'millionTokens' },
        ],
      },
      type: 'chat',
    });

    expect(cost).toEqual({ input: '1×', kind: 'chat-split', output: '4×' });
  });

  it('shows π per image from the catalog estimate', () => {
    const cost = getTeamModelCost({
      id: 'img1',
      pricing: { approximatePricePerImage: 0.04, currency: 'USD', units: [] },
      type: 'image',
    });

    expect(cost).toEqual({ kind: 'per-image', piAmount: '800K' });
  });

  it('shows π per video from the generation unit', () => {
    const cost = getTeamModelCost({
      id: 'vid1',
      pricing: {
        currency: 'USD',
        units: [{ name: 'videoGeneration', rate: 0.08, strategy: 'fixed', unit: 'video' }],
      },
      type: 'video',
    });

    expect(cost).toEqual({ kind: 'per-video', piAmount: '1.6M' });
  });

  it('shows USD media estimates for managers, including prices below a microdollar', () => {
    expect(
      getTeamModelCost(
        { id: 'img1', type: 'image', approximatePricePerImage: 0.04 },
        'en-US',
        'usd',
      ),
    ).toEqual({ kind: 'per-image', usdAmount: '$0.04' });
    expect(
      getTeamModelCost(
        { id: 'vid1', type: 'video', approximatePricePerVideo: 0.0000005 },
        'en-US',
        'usd',
      ),
    ).toEqual({ kind: 'per-video', usdAmount: '$0.0000005' });
  });

  it('returns null when the catalog has no usable price', () => {
    expect(getTeamModelCost({ id: 'm3', type: 'chat' })).toBeNull();
    expect(getTeamModelCost({ id: 'img2', type: 'image' })).toBeNull();
  });

  it('returns null for embedding infra (no per-team cost display)', () => {
    expect(
      getTeamModelCost({
        id: 'google/gemini-embedding-2',
        pricing: {
          currency: 'USD',
          units: [{ name: 'textInput', rate: 0.02, strategy: 'fixed', unit: 'millionTokens' }],
        },
        type: 'embedding',
      }),
    ).toBeNull();
  });
});

describe('isAlwaysOnTeamModel', () => {
  it('marks only embeddings as always on', () => {
    expect(isAlwaysOnTeamModel({ id: OPENROUTER_AUTO_MODEL_ID, type: 'chat' })).toBe(false);
    expect(isAlwaysOnTeamModel({ id: 'google/gemini-embedding-2', type: 'embedding' })).toBe(true);
    expect(isAlwaysOnTeamModel({ id: 'c1', type: 'chat' })).toBe(false);
    expect(isAlwaysOnTeamModel({ id: 'i1', type: 'image' })).toBe(false);
  });
});

describe('formatCoefficientLabel', () => {
  it('isolates a single coefficient for RTL-safe plain-text rendering', () => {
    expect(formatCoefficientLabel({ coefficient: '4×', kind: 'chat-single' })).toBe('⁦4×⁩');
  });

  it('isolates a split input/output coefficient', () => {
    expect(formatCoefficientLabel({ input: '1×', kind: 'chat-split', output: '4×' })).toBe(
      '⁦↑1× ↓4×⁩',
    );
  });

  it('returns null for per-asset costs', () => {
    expect(formatCoefficientLabel({ kind: 'per-image', piAmount: '800K' })).toBeNull();
    expect(formatCoefficientLabel({ kind: 'per-video', piAmount: '1.6M' })).toBeNull();
  });
});

it('uses the CVC catalog for bulk grants and excludes disabled models', async () => {
  const models = await getTeamCatalog(async (provider) =>
    provider === 'cheapvibecode'
      ? [
          { id: 'glm-5.3-flash', type: 'chat' },
          { id: 'kling-video-v3', type: 'video' },
          { enabled: false, id: 'disabled', type: 'chat' },
          { id: 'openrouter/auto', type: 'chat' },
          { id: 'openai/gpt-image-2', type: 'image' },
          { id: 'gpt-4o-transcribe', type: 'asr' },
        ]
      : [{ id: 'google/gemini-embedding-2', type: 'embedding' }],
  );
  expect(collectEnableAllModelIds(buildTeamModelTabs(models))).toEqual([
    'glm-5.3-flash',
    'kling-video-v3',
  ]);
});
