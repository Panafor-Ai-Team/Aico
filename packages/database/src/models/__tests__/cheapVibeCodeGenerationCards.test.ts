import type * as BusinessConst from '@lobechat/business-const';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '../../core/getTestDB';
import {
  openrouterModelCatalog,
  openrouterModelSyncRuns,
  openrouterModelSyncState,
} from '../../schemas';
import type { LobeChatDatabase } from '../../type';

vi.mock('@lobechat/business-const', async (importOriginal) => ({
  ...(await importOriginal<typeof BusinessConst>()),
  MANAGED_PROVIDER_ID: 'cheapvibecode',
}));

let db: LobeChatDatabase;

beforeEach(async () => {
  db = await getTestDB();
  await db.delete(openrouterModelCatalog);
  await db.delete(openrouterModelSyncRuns);
  await db.delete(openrouterModelSyncState);
}, 30_000);

const byId = <T extends { id: string }>(rows: T[]) =>
  Object.fromEntries(rows.map((row) => [row.id, row])) as Record<string, T>;

const imageIds = [
  'gpt-image-2',
  'gpt-image-2.5-flare',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.6-flare',
  'gpt-image-2.6-sunburst',
];

const imagePricing = {
  approximatePricePerImage: 0.006,
  units: [{ name: 'imageGeneration', rate: 0.006, strategy: 'fixed', unit: 'image' }],
};

describe('CheapVibeCode generation models', () => {
  it('adds the media models a text-only /v1/models never lists', async () => {
    const { OpenRouterModelCatalogModel } = await import('../openrouterModelCatalog');
    const catalog = new OpenRouterModelCatalogModel(db);

    await catalog.replaceCatalog({
      models: [{ id: 'claude-fable-5', type: 'chat' }],
      triggeredBy: 'test',
    });

    const models = byId(await catalog.listAsProviderModels());

    const pricingRows = byId(await catalog.listPricingRows());
    for (const id of imageIds) {
      expect(models[id]).toMatchObject({
        enabled: true,
        parameters: {
          imageUrls: { maxCount: 16 },
          quality: { default: 'medium', enum: ['low', 'medium', 'high', 'auto'] },
          size: {
            enum: expect.arrayContaining([
              'auto',
              '1024x1024',
              '1536x1024',
              '1024x1536',
              '2048x2048',
              '2048x1152',
              '3840x2160',
              '2160x3840',
            ]),
          },
        },
        pricing: imagePricing,
        type: 'image',
      });
      expect(pricingRows[id].pricing).toEqual(imagePricing);
    }
    expect(models['kling-video-v3']).toMatchObject({ enabled: true, type: 'video' });
    expect(models['minimax-video-h3']).toMatchObject({ enabled: true, type: 'video' });
    expect(models['gpt-4o-transcribe']).toMatchObject({ enabled: true, type: 'asr' });
    // Retired from CVC's media list (2026-10-28).
    for (const id of ['nano-banana-2', 'grok-imagine-image', 'grok-imagine-video']) {
      expect(models[id]).toBeUndefined();
    }
    // Kling: resolution × audio per-second lookup.
    expect(((models['kling-video-v3'] as any).pricing?.units?.[0] as any).lookup).toMatchObject({
      prices: {
        '1080p_false': expect.any(Number),
        '1080p_true': expect.any(Number),
        '4k_false': expect.any(Number),
        '4k_true': expect.any(Number),
        '720p_false': expect.any(Number),
        '720p_true': expect.any(Number),
      },
      pricingParams: ['resolution', 'generateAudio'],
    });
    expect((models['kling-video-v3'] as any).parameters.duration).toMatchObject({
      max: 15,
      min: 3,
    });
    expect((models['minimax-video-h3'] as any).parameters.imageUrls.maxCount).toBe(4);
    expect((models['minimax-video-h3'] as any).parameters.resolution.enum).toEqual(['768p', '2k']);
  });

  it('stops serving retired media and embedding rows before the next sync deletes them', async () => {
    const { OpenRouterModelCatalogModel } = await import('../openrouterModelCatalog');
    const now = new Date();
    await db.insert(openrouterModelCatalog).values(
      [
        ['openrouter/auto', 'chat'],
        ['glm-5.3', 'chat'],
        ['grok-imagine-video', 'video'],
        ['grok-imagine-image', 'image'],
        ['nano-banana-2', 'image'],
        ['openai/text-embedding-3-small', 'embedding'],
      ].map(([id, type]) => ({ enabled: true, id, payload: {}, syncedAt: now, type })),
    );

    const models = byId(await new OpenRouterModelCatalogModel(db).listAsProviderModels());

    for (const id of [
      'grok-imagine-video',
      'grok-imagine-image',
      'nano-banana-2',
      'openai/text-embedding-3-small',
    ]) {
      expect(models[id]).toBeUndefined();
    }
    expect(models['glm-5.3']).toBeDefined();
    expect(models['kling-video-v3']).toMatchObject({ type: 'video' });
    expect(models['google/gemini-embedding-2']).toMatchObject({ type: 'embedding' });
  });

  it('backfills them on the serve path for a catalog synced before they existed', async () => {
    const { OpenRouterModelCatalogModel } = await import('../openrouterModelCatalog');
    await db.insert(openrouterModelCatalog).values({
      enabled: true,
      id: 'openrouter/auto',
      payload: {},
      syncedAt: new Date(),
      type: 'chat',
    });

    const models = byId(await new OpenRouterModelCatalogModel(db).listAsProviderModels());

    for (const id of imageIds) {
      expect(models[id]).toMatchObject({ enabled: true, pricing: imagePricing, type: 'image' });
    }
    expect(models['kling-video-v3']).toMatchObject({ type: 'video' });
  });

  it('replaces stale image quality pricing and restores edit controls before sync', async () => {
    const { OpenRouterModelCatalogModel } = await import('../openrouterModelCatalog');
    await db.insert(openrouterModelCatalog).values([
      { enabled: true, id: 'openrouter/auto', payload: {}, syncedAt: new Date(), type: 'chat' },
      {
        enabled: true,
        id: 'gpt-image-2.5-sunburst',
        payload: { parameters: { prompt: { default: '' } } },
        pricing: {
          approximatePricePerImage: 0.004,
          units: [
            {
              lookup: {
                prices: { high: 0.006, low: 0.002, medium: 0.004 },
                pricingParams: ['quality'],
              },
              name: 'imageGeneration',
              strategy: 'lookup',
              unit: 'image',
            },
          ],
        },
        syncedAt: new Date(),
        type: 'image',
      },
    ]);

    const model = byId(await new OpenRouterModelCatalogModel(db).listAsProviderModels())[
      'gpt-image-2.5-sunburst'
    ] as any;

    expect(model.parameters.quality.default).toBe('medium');
    expect(model.parameters.imageUrls.maxCount).toBe(16);
    expect(model.parameters.size.enum).toEqual(
      expect.arrayContaining(['auto', '1024x1024', '3840x2160', '2160x3840']),
    );
    expect(model.description).toMatch(/Sunburst/);
    expect(model.pricing).toEqual(imagePricing);
  });

  it('lets GPT Image 2 take several reference images and Kling one first and last frame', async () => {
    const { OpenRouterModelCatalogModel } = await import('../openrouterModelCatalog');
    await db.insert(openrouterModelCatalog).values([
      { enabled: true, id: 'openrouter/auto', payload: {}, syncedAt: new Date(), type: 'chat' },
      {
        enabled: true,
        id: 'gpt-image-2',
        // Single-image schema persisted by an earlier sync.
        payload: { parameters: { imageUrls: { default: [], maxCount: 1 }, prompt: {} } },
        syncedAt: new Date(),
        type: 'image',
      },
    ]);

    const models = byId(await new OpenRouterModelCatalogModel(db).listAsProviderModels()) as any;

    expect(models['gpt-image-2'].parameters.imageUrls.maxCount).toBe(16);
    expect(models['gpt-image-2'].parameters.quality.default).toBe('medium');
    // Kling takes frames, not `reference_images`, so it must not offer several.
    expect(models['kling-video-v3'].parameters.imageUrl).toEqual({ default: null });
    expect(models['kling-video-v3'].parameters.endImageUrl).toEqual({ default: null });
    expect(models['kling-video-v3'].parameters.imageUrls).toBeUndefined();
  });

  it('offers an image upload for Kling Video V3 even from a row synced before it', async () => {
    const { OpenRouterModelCatalogModel } = await import('../openrouterModelCatalog');
    await db.insert(openrouterModelCatalog).values([
      { enabled: true, id: 'openrouter/auto', payload: {}, syncedAt: new Date(), type: 'chat' },
      {
        enabled: true,
        id: 'kling-video-v3',
        // Text-to-video-only schema persisted by an earlier sync.
        payload: { parameters: { duration: { default: 5 }, prompt: { default: '' } } },
        syncedAt: new Date(),
        type: 'video',
      },
    ]);

    const video = byId(await new OpenRouterModelCatalogModel(db).listAsProviderModels())[
      'kling-video-v3'
    ] as any;

    expect(video.parameters.imageUrl).toEqual({ default: null });
    expect(video.enabled).toBe(true);
  });

  it('overlays Kling Video V3 pricing on a row synced without a price table', async () => {
    const { OpenRouterModelCatalogModel } = await import('../openrouterModelCatalog');
    await db.insert(openrouterModelCatalog).values([
      { enabled: true, id: 'openrouter/auto', payload: {}, syncedAt: new Date(), type: 'chat' },
      {
        enabled: true,
        id: 'kling-video-v3',
        payload: { parameters: { duration: { default: 5 }, prompt: { default: '' } } },
        pricing: null,
        syncedAt: new Date(),
        type: 'video',
      },
    ]);

    const video = byId(await new OpenRouterModelCatalogModel(db).listAsProviderModels())[
      'kling-video-v3'
    ];

    expect(video.pricing?.units?.[0]).toMatchObject({
      name: 'videoGeneration',
      strategy: 'lookup',
    });
  });

  it('keeps an admin switching a generator off across the next sync', async () => {
    const { OpenRouterModelCatalogModel } = await import('../openrouterModelCatalog');
    const catalog = new OpenRouterModelCatalogModel(db);
    await catalog.replaceCatalog({
      models: [{ id: 'glm-5.3', type: 'chat' }],
      triggeredBy: 'test',
    });

    await catalog.setModelsEnabled(['kling-video-v3', 'gpt-image-2.6-flare'], false);
    await catalog.replaceCatalog({
      models: [{ id: 'glm-5.3', type: 'chat' }],
      triggeredBy: 'cron',
    });

    const models = byId(await catalog.listAsProviderModels());
    expect(models['kling-video-v3'].enabled).toBe(false);
    expect(models['gpt-image-2.6-flare'].enabled).toBe(false);
    expect(models['gpt-image-2.6-sunburst'].enabled).toBe(true);
  });

  it('backfills reasoningEffort on reasoning chat models missing the extendParam', async () => {
    const { OpenRouterModelCatalogModel } = await import('../openrouterModelCatalog');
    await db.insert(openrouterModelCatalog).values({
      abilities: { reasoning: true },
      enabled: true,
      id: 'gpt-5.6-terra',
      payload: {},
      settings: {},
      syncedAt: new Date(),
      type: 'chat',
    });

    const models = byId(await new OpenRouterModelCatalogModel(db).listAsProviderModels());

    expect(models['gpt-5.6-terra'].settings?.reasoningEffort).toEqual({
      default: 'medium',
      levels: ['low', 'medium', 'high'],
    });
  });
});

it('can list and disable an unsynced generation card and counts only persisted matches', async () => {
  const { OpenRouterModelCatalogModel } = await import('../openrouterModelCatalog');
  const catalog = new OpenRouterModelCatalogModel(db);
  const id = 'gpt-image-2.6-flare';
  expect(byId(await catalog.listCoefficients())[id]?.enabled).toBe(true);
  expect(await catalog.setModelsEnabled([id, id, 'unknown-id'], false)).toBe(1);
  expect(byId(await catalog.listAsProviderModels())[id]?.enabled).toBe(false);
  await catalog.replaceCatalog({ models: [], triggeredBy: 'test' });
  expect(byId(await catalog.listCoefficients())[id]?.enabled).toBe(false);
  expect(byId(await catalog.listAsProviderModels())[id]?.enabled).toBe(false);
});
