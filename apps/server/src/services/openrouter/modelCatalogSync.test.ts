import type { ChatModelCard } from '@lobechat/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { OpenRouterModelCatalogModel } from '@/database/models/openrouterModelCatalog';
import { openrouterModelCatalog, openrouterModelSyncState } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

const listCvcModels = vi.hoisted(() => vi.fn());
vi.mock('@/server/services/managedProvider', () => ({
  getManagedProviderClient: () => ({ listModels: listCvcModels, providerId: 'cheapvibecode' }),
}));
vi.mock('@lobechat/model-runtime', () => ({
  fetchOpenRouterModels: () => {
    throw new Error('OpenRouter must not supply the managed catalog');
  },
}));

describe('OpenRouterModelCatalogSyncService', () => {
  let db: LobeChatDatabase;

  beforeEach(async () => {
    db = await getTestDB();
    await db.delete(openrouterModelCatalog);
    await db.delete(openrouterModelSyncState);
    listCvcModels.mockReset();
  }, 30_000);

  it('syncs interleaved Panaken developers and keeps the last good prices on a partial refresh', async () => {
    vi.stubEnv('AICO_PANAKEN', '1');
    try {
      const { OpenRouterModelCatalogSyncService } = await import('./modelCatalogSync');
      const service = new OpenRouterModelCatalogSyncService(db);
      const catalog = new OpenRouterModelCatalogModel(db);
      const oldPrice = {
        units: [{ name: 'textInput', rate: 0.04, strategy: 'fixed', unit: 'millionTokens' }],
      } as const;
      await catalog.replaceCatalog({
        models: [
          { id: 'old', pricing: { units: [...oldPrice.units] }, type: 'chat' },
          {
            id: 'prior-panaken',
            pricing: { units: [{ ...oldPrice.units[0], rate: 0.05 }] },
            type: 'chat',
          },
          {
            id: 'tagged-cvc',
            pricing: { creditsPerUsd: 25_000_000, units: [...oldPrice.units] },
            type: 'chat',
          },
        ],
        triggeredBy: 'test',
      });
      listCvcModels.mockResolvedValue([{ id: 'new', type: 'chat' }]);
      expect((await service.sync('test')).lastStatus).toBe('error');
      const previous = (await catalog.listAsProviderModels()).find((m) => m.id === 'old');
      expect(previous?.pricing).toEqual(oldPrice);
      // A pre-upgrade Panaken snapshot has no tag. Keep the admin's existing
      // gateway fallback until a complete tagged response replaces it.
      const legacy = await service.listCatalogCoefficients();
      expect(legacy.find((m) => m.id === 'prior-panaken')?.publishedBp).toBe(10_000);
      expect(legacy.find((m) => m.id === 'tagged-cvc')?.publishedBp).toBe(10_000);

      const chat = (company: string, id: string, rate: number): ChatModelCard => ({
        company,
        id,
        pricing: {
          creditsPerUsd: 20_000_000,
          units: [
            { name: 'textInput', rate, strategy: 'fixed', unit: 'millionTokens' },
            { name: 'textOutput', rate, strategy: 'fixed', unit: 'millionTokens' },
          ],
        },
        type: 'chat',
        vision: false,
      });
      const models = [
        chat('OpenAI', 'gpt-6-sol', 0.075),
        chat('Anthropic', 'claude-sonnet-5', 0.15),
        chat('NVIDIA', 'nemotron-3-ultra', 0.00005),
        chat('Anthropic', 'claude-opus-5', 0.3),
      ];
      listCvcModels.mockResolvedValue(models);
      expect((await service.sync('test')).lastStatus).toBe('success');
      const chats = (await catalog.listAsProviderModels()).filter((m) => m.type === 'chat');
      const ids = ['gpt-6-sol', 'claude-sonnet-5', 'claude-opus-5', 'nemotron-3-ultra'];
      expect(chats.map((m) => m.id)).toEqual(ids);
      expect(chats[2]).toMatchObject({
        abilities: { vision: false },
        company: 'Anthropic',
        pricing: { creditsPerUsd: 20_000_000 },
      });
      const coefficients = await service.listCatalogCoefficients();
      expect(coefficients.filter((m) => ids.includes(m.id)).map((m) => m.id)).toEqual(ids);
      expect(coefficients.find((m) => m.id === 'claude-opus-5')?.publishedBp).toBe(60_000);
      expect(coefficients.find((m) => m.id === 'nemotron-3-ultra')?.publishedBp).toBe(10);
      listCvcModels.mockResolvedValue([
        ...models.slice(0, 3),
        { ...models[3], pricing: undefined },
      ]);
      expect((await service.sync('test')).lastStatus).toBe('error');
      expect(
        (await service.listCatalogCoefficients()).find((m) => m.id === 'claude-opus-5')
          ?.publishedBp,
      ).toBe(60_000);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('writes catalog rows on successful fetch', async () => {
    listCvcModels.mockResolvedValue([
      {
        displayName: 'GLM Flash',
        functionCall: true,
        id: 'glm-5.3-flash',
        maxOutput: 16_384,
        pricing: { units: [] },
        releasedAt: '2025-01-01',
        type: 'chat',
        vision: true,
      },
      {
        displayName: 'Auto',
        functionCall: true,
        id: 'openrouter/auto',
        type: 'chat',
        vision: true,
      },
    ]);

    const { OpenRouterModelCatalogSyncService } = await import('./modelCatalogSync');
    const service = new OpenRouterModelCatalogSyncService(db);
    const status = await service.sync('manual:admin-1');

    expect(status).toMatchObject({
      lastStatus: 'success',
      lastTriggeredBy: 'manual:admin-1',
      // One chat, eight CVC media cards and Gemini embeddings.
      modelCount: 10,
    });

    const catalog = new OpenRouterModelCatalogModel(db);
    const models = await catalog.listAsProviderModels();
    expect(models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          abilities: expect.objectContaining({ functionCall: true, vision: true }),
          displayName: 'GLM Flash',
          enabled: true,
          id: 'glm-5.3-flash',
          type: 'chat',
        }),
        expect.objectContaining({
          enabled: true,
          id: 'gpt-image-2',
          type: 'image',
        }),
        expect.objectContaining({
          displayName: 'Gemini Embedding 2',
          enabled: true,
          id: 'google/gemini-embedding-2',
          type: 'embedding',
        }),
      ]),
    );

    // The usage ledger bounds a hold by the model's own output cap.
    const pricingRows = await catalog.listPricingRows();
    expect(pricingRows.find((row) => row.id === 'glm-5.3-flash')?.maxOutput).toBe(16_384);
    expect(pricingRows.find((row) => row.id === 'openrouter/auto')).toBeUndefined();
    expect(models.some((row) => row.id === 'openrouter/auto')).toBe(false);
  });

  it('records failure status when CVC fetch throws', async () => {
    listCvcModels.mockRejectedValue(new Error('network down'));

    const { OpenRouterModelCatalogSyncService } = await import('./modelCatalogSync');
    const service = new OpenRouterModelCatalogSyncService(db);
    const status = await service.sync('cron');

    expect(status).toMatchObject({
      lastError: 'network down',
      lastStatus: 'error',
      lastTriggeredBy: 'cron',
    });
  });
  it('keeps the previous catalog when upstream returns a truncated list', async () => {
    const chat = (id: string) => ({ displayName: id, id, pricing: { units: [] }, type: 'chat' });
    listCvcModels.mockResolvedValue(
      ['chat-1', 'chat-2', 'chat-3', 'chat-4', 'chat-5', 'chat-6'].map(chat),
    );

    const { OpenRouterModelCatalogSyncService } = await import('./modelCatalogSync');
    const service = new OpenRouterModelCatalogSyncService(db);
    expect((await service.sync('cron')).lastStatus).toBe('success');

    listCvcModels.mockResolvedValue([chat('chat-1')]);
    const status = await service.sync('cron');

    expect(status.lastStatus).toBe('error');
    expect(status.lastError).toContain('Refused catalog with 1 chat models (had 6)');
    const ids = (await new OpenRouterModelCatalogModel(db).listPricingRows()).map((r) => r.id);
    expect(ids).toEqual(
      expect.arrayContaining(['chat-1', 'chat-2', 'chat-3', 'chat-4', 'chat-5', 'chat-6']),
    );

    // A full-size list still replaces the catalog, including removals.
    listCvcModels.mockResolvedValue(['chat-1', 'chat-2', 'chat-3', 'chat-4', 'chat-5'].map(chat));
    expect((await service.sync('cron')).lastStatus).toBe('success');
    const after = (await new OpenRouterModelCatalogModel(db).listPricingRows()).map((r) => r.id);
    expect(after).not.toContain('chat-6');
  });
});

describe('catalogFetchRejection', () => {
  const priced = { units: [] };
  const chat = (id: string, pricing?: unknown) =>
    ({ id, pricing, type: 'chat' }) as unknown as ChatModelCard;

  it('refuses to replace a working catalog with only retired aliases', async () => {
    const { catalogFetchRejection } = await import('./modelCatalogSync');
    expect(
      catalogFetchRejection({
        existingChatCount: 1,
        fetched: [chat('openrouter/auto'), chat('aico/auto')],
        requirePricing: false,
      }),
    ).toBeTruthy();
  });

  it('protects small catalogs after the provider filters out its last retired route', async () => {
    const { catalogFetchRejection } = await import('./modelCatalogSync');
    expect(
      catalogFetchRejection({ existingChatCount: 1, fetched: [], requirePricing: false }),
    ).toBeTruthy();
  });

  it('accepts a first sync into an empty catalog', async () => {
    const { catalogFetchRejection } = await import('./modelCatalogSync');
    expect(
      catalogFetchRejection({ existingChatCount: 0, fetched: [chat('a')], requirePricing: false }),
    ).toBeNull();
  });

  it('refuses a coefficient catalog where no chat model is priced', async () => {
    const { catalogFetchRejection } = await import('./modelCatalogSync');
    const fetched = [chat('a'), chat('b')];
    expect(
      catalogFetchRejection({ existingChatCount: 2, fetched, requirePricing: true }),
    ).toContain('no priced chat models');
    expect(
      catalogFetchRejection({ existingChatCount: 2, fetched, requirePricing: false }),
    ).toBeNull();
    expect(
      catalogFetchRejection({
        existingChatCount: 2,
        fetched: [chat('a', priced), chat('b')],
        requirePricing: true,
      }),
    ).toBeNull();
  });
});
