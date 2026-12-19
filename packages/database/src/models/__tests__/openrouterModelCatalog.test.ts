import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '../../core/getTestDB';
import {
  openrouterModelCatalog,
  openrouterModelSyncRuns,
  openrouterModelSyncState,
} from '../../schemas';
import type { LobeChatDatabase } from '../../type';
import {
  OpenRouterModelCatalogModel,
  withCheapVibeCodeChatAbilities,
} from '../openrouterModelCatalog';

let db: LobeChatDatabase;
let catalog: OpenRouterModelCatalogModel;

beforeEach(async () => {
  db = await getTestDB();
  await db.delete(openrouterModelCatalog);
  await db.delete(openrouterModelSyncState);
  await db.delete(openrouterModelSyncRuns);
  catalog = new OpenRouterModelCatalogModel(db);
}, 30_000);

describe('OpenRouterModelCatalogModel', () => {
  it('keeps the embedding and chat but suppresses bundled media on Panaken across syncs', async () => {
    vi.stubEnv('AICO_PANAKEN', '1');
    try {
      for (const sync of [false, true]) {
        if (sync)
          await catalog.replaceCatalog({
            models: [{ id: 'glm-5.3-flash', type: 'chat' }],
            triggeredBy: 'test',
          });
        const models = await catalog.listAsProviderModels();
        expect(models.find((m) => m.id === 'google/gemini-embedding-2')?.enabled).toBe(true);
        if (sync) expect(models.find((m) => m.id === 'glm-5.3-flash')?.enabled).toBe(true);
        expect(
          models.filter((m) => m.enabled && ['image', 'video', 'asr'].includes(m.type ?? '')),
        ).toEqual([]);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('lists pricing rows with the output cap kept in the payload', async () => {
    await catalog.replaceCatalog({
      models: [
        {
          contextWindowTokens: 200_000,
          id: 'glm-5.3-flash',
          maxOutput: 32_000,
          pricing: {
            units: [{ name: 'textInput', rate: 0.012, strategy: 'fixed', unit: 'millionTokens' }],
          },
          type: 'chat',
        },
        { id: 'no-cap', type: 'chat' },
      ],
      triggeredBy: 'test',
    });

    const rows = await catalog.listPricingRows();
    expect(rows.find((row) => row.id === 'glm-5.3-flash')).toMatchObject({
      contextWindowTokens: 200_000,
      maxOutput: 32_000,
      type: 'chat',
    });
    expect(rows.find((row) => row.id === 'no-cap')?.maxOutput).toBeNull();
  });

  it('keeps stale OpenRouter rows out of CVC even before the next sync', async () => {
    await db.insert(openrouterModelCatalog).values(
      [
        { id: 'openai/gpt-4o-mini', type: 'chat' },
        { id: 'openai/text-embedding-3-small', type: 'embedding' },
        { id: 'google/gemini-embedding-2', type: 'embedding' },
      ].map((model) => ({ ...model, enabled: true, payload: {}, syncedAt: new Date() })),
    );
    const rows = await catalog.listAsProviderModels(
      async () => [{ id: 'glm-5.3-flash', type: 'chat', enabled: true }] as any,
    );
    expect(rows.filter((m) => m.type === 'chat').map((m) => m.id)).toEqual(['glm-5.3-flash']);
    expect(rows.filter((m) => m.type === 'embedding').map((m) => m.id)).toEqual([
      'google/gemini-embedding-2',
    ]);
    expect((await catalog.listCoefficients()).map((m) => m.id).sort()).toEqual(
      rows
        .filter((m) => m.type !== 'chat')
        .map((m) => m.id)
        .sort(),
    );
  });

  it('starts with never-synced status', async () => {
    await expect(catalog.getSyncStatus()).resolves.toMatchObject({
      lastStatus: 'never',
      modelCount: 0,
    });
    await expect(catalog.count()).resolves.toBe(0);
  });

  it('enables every model in a fresh snapshot, whatever its family or age', async () => {
    await catalog.replaceCatalog({
      models: [
        { displayName: 'GPT old', id: 'gpt-old', releasedAt: '2024-01-01', type: 'chat' },
        { displayName: 'GPT 1', id: 'gpt-1', releasedAt: '2024-06-01', type: 'chat' },
        { displayName: 'GPT 2', id: 'gpt-2', releasedAt: '2025-01-01', type: 'chat' },
        { displayName: 'GPT 3', id: 'gpt-3', releasedAt: '2025-06-01', type: 'chat' },
        { displayName: 'GPT 4', id: 'gpt-4', releasedAt: '2025-12-01', type: 'chat' },
        {
          displayName: 'Claude',
          id: 'claude-1',
          releasedAt: '2025-01-01',
          type: 'chat',
        },
        {
          displayName: 'Gemini',
          id: 'gemini-1',
          releasedAt: '2025-01-01',
          type: 'chat',
        },
        {
          displayName: 'DeepSeek',
          id: 'deepseek-chat',
          releasedAt: '2026-01-01',
          type: 'chat',
        },
        {
          displayName: 'DALL-E',
          id: 'dall-e',
          releasedAt: '2026-01-01',
          type: 'image',
        },
        {
          displayName: 'Veo 3',
          id: 'veo-3',
          releasedAt: '2026-01-01',
          type: 'video',
        },
      ],
      triggeredBy: 'manual:admin',
    });

    const rows = await catalog.listAsProviderModels();
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));

    expect(byId['gpt-4'].enabled).toBe(true);
    expect(byId['gpt-3'].enabled).toBe(true);
    expect(byId['gpt-2'].enabled).toBe(true);
    expect(byId['gpt-1'].enabled).toBe(true);
    expect(byId['claude-1'].enabled).toBe(true);
    expect(byId['gemini-1'].enabled).toBe(true);
    expect(byId['dall-e']).toBeUndefined();
    expect(byId['gpt-image-2'].enabled).toBe(true);
    expect(byId['veo-3']).toBeUndefined();
    expect(byId['kling-video-v3'].enabled).toBe(true);
    // Neither the oldest model of a curated family nor a vendor outside
    // google is held back any more — the admin decides.
    expect(byId['gpt-old'].enabled).toBe(true);
    expect(byId['deepseek-chat'].enabled).toBe(true);

    const status = await catalog.getSyncStatus();
    expect(status).toMatchObject({
      lastStatus: 'success',
      lastTriggeredBy: 'manual:admin',
      // Eight chat models, eight CVC media cards and Gemini.
      modelCount: 17,
    });
  });

  it('preserves an admin-set enabled flag across a re-sync, and enables new ids', async () => {
    await catalog.replaceCatalog({
      models: [
        { displayName: 'GPT-A', id: 'gpt-a', releasedAt: '2025-01-01', type: 'chat' },
        { displayName: 'Claude', id: 'claude-a', releasedAt: '2025-01-01', type: 'chat' },
      ],
      triggeredBy: 'manual:admin',
    });

    // The admin turns one model off. A sync must not undo that.
    await catalog.setModelsEnabled(['gpt-a'], false);

    await catalog.replaceCatalog({
      models: [
        {
          displayName: 'GPT-A refreshed',
          id: 'gpt-a',
          releasedAt: '2024-01-01',
          type: 'chat',
        },
        { displayName: 'GPT-B', id: 'gpt-b', releasedAt: '2026-01-01', type: 'chat' },
        { displayName: 'Gemini', id: 'gemini-b', releasedAt: '2025-06-01', type: 'chat' },
      ],
      triggeredBy: 'cron',
    });

    const rows = await catalog.listAsProviderModels();
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));

    // Still off, while every other column refreshes from the snapshot.
    expect(byId['gpt-a'].enabled).toBe(false);
    expect(byId['gpt-a'].displayName).toBe('GPT-A refreshed');
    // Ids the catalog has not seen before arrive enabled.
    expect(byId['gpt-b'].enabled).toBe(true);
    expect(byId['gemini-b'].enabled).toBe(true);
    expect(byId['claude-a']).toBeUndefined();

    const status = await catalog.getSyncStatus();
    expect(status).toMatchObject({
      lastStatus: 'success',
      lastTriggeredBy: 'cron',
      // Three chat models and nine built-in media and embedding cards.
      modelCount: 12,
    });
    expect(status.lastSyncedAt).toBeTruthy();
  });

  it('turns models back on in bulk', async () => {
    await catalog.replaceCatalog({
      models: [
        { displayName: 'GPT-A', id: 'gpt-a', releasedAt: '2025-01-01', type: 'chat' },
        { displayName: 'GPT-B', id: 'gpt-b', releasedAt: '2025-01-01', type: 'chat' },
      ],
      triggeredBy: 'manual:admin',
    });

    await catalog.setModelsEnabled(['gpt-a', 'gpt-b'], false);
    await expect(catalog.setModelsEnabled(['gpt-a', 'gpt-b'], true)).resolves.toBe(2);

    const byId = Object.fromEntries((await catalog.listAsProviderModels()).map((r) => [r.id, r]));
    expect(byId['gpt-a'].enabled).toBe(true);
    expect(byId['gpt-b'].enabled).toBe(true);
  });

  it('records sync errors without clearing prior success metadata', async () => {
    await catalog.replaceCatalog({
      models: [{ displayName: 'X', id: 'x', type: 'chat' }],
      triggeredBy: 'cron',
    });

    const afterError = await catalog.markSyncError({
      error: 'OpenRouter down',
      triggeredBy: 'manual:ops',
    });

    expect(afterError).toMatchObject({
      lastError: 'OpenRouter down',
      lastStatus: 'error',
      lastTriggeredBy: 'manual:ops',
      modelCount: 10,
    });
    expect(afterError.lastSyncedAt).toBeTruthy();

    const history = await catalog.listSyncRuns(10);
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      error: 'OpenRouter down',
      status: 'error',
      triggeredBy: 'manual:ops',
    });
    expect(history[1]).toMatchObject({
      addedModelIds: expect.arrayContaining(['x']),
      status: 'success',
      triggeredBy: 'cron',
    });
  });

  it('records added and removed model ids across syncs', async () => {
    await catalog.replaceCatalog({
      models: [
        { displayName: 'A', id: 'a', type: 'chat' },
        { displayName: 'B', id: 'b', type: 'chat' },
      ],
      triggeredBy: 'manual:1',
    });

    await catalog.replaceCatalog({
      models: [
        { displayName: 'B', id: 'b', type: 'chat' },
        { displayName: 'C', id: 'c', type: 'chat' },
      ],
      triggeredBy: 'manual:2',
    });

    const [latest] = await catalog.listSyncRuns(1);
    expect(latest).toMatchObject({
      addedModelIds: ['c'],
      removedModelIds: ['a'],
      status: 'success',
      triggeredBy: 'manual:2',
    });
  });

  it('injects the default embedding model even when the live sync omits it, and keeps it enabled', async () => {
    await catalog.replaceCatalog({
      models: [{ displayName: 'GPT-A', id: 'gpt-a', type: 'chat' }],
      triggeredBy: 'manual:admin',
    });

    const rows = await catalog.listAsProviderModels();
    const embedding = rows.find((r) => r.id === 'google/gemini-embedding-2');
    expect(embedding).toMatchObject({ enabled: true, type: 'embedding' });

    // Stays present and enabled across a re-sync.
    await catalog.replaceCatalog({
      models: [{ displayName: 'GPT-B', id: 'gpt-b', type: 'chat' }],
      triggeredBy: 'cron',
    });
    const rowsAfterResync = await catalog.listAsProviderModels();
    expect(rowsAfterResync.find((r) => r.id === 'google/gemini-embedding-2')).toMatchObject({
      enabled: true,
    });
  });

  it('backfills the default embedding model on the serve path for catalogs synced before the injection', async () => {
    const now = new Date();
    // Simulate a catalog synced before the embedding injection: rows written
    // directly, bypassing replaceCatalog, so no embedding row exists.
    await db.insert(openrouterModelCatalog).values([
      {
        displayName: 'GPT-A',
        enabled: true,
        id: 'gpt-a',
        payload: {},
        releasedAt: '2025-01-01',
        syncedAt: now,
        type: 'chat',
      },
      {
        displayName: 'Panachat Auto',
        enabled: true,
        id: 'openrouter/auto',
        payload: {},
        syncedAt: now,
        type: 'chat',
      },
    ]);

    const rows = await catalog.listAsProviderModels();
    expect(rows.find((r) => r.id === 'google/gemini-embedding-2')).toMatchObject({
      enabled: true,
      type: 'embedding',
    });
  });

  it('reseeds default enabled flags from existing rows', async () => {
    const now = new Date();
    await db.insert(openrouterModelCatalog).values([
      {
        enabled: true,
        id: 'deepseek/old',
        payload: {},
        releasedAt: '2026-01-01',
        syncedAt: now,
        type: 'chat',
      },
      {
        enabled: false,
        id: 'glm-5.3-flash',
        payload: {},
        releasedAt: '2025-12-01',
        syncedAt: now,
        type: 'chat',
      },
    ]);

    await expect(catalog.reseedDefaultEnabledFlags()).resolves.toBe(1);

    const rows = await catalog.listAsProviderModels();
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId['glm-5.3-flash'].enabled).toBe(true);
    expect(byId['deepseek/old']).toBeUndefined();
  });

  it('recovers the published CVC coefficient from the synced pricing', async () => {
    // Regression: the sync stores the coefficient only as pricing, so reading
    // `payload.multiplier` showed every model as unpublished (x1.00 in the admin
    // table), inviting an override that stacked on top of the real coefficient.
    const cvcUnit = (rate: number) => ({
      units: [
        {
          name: 'textInput' as const,
          rate,
          strategy: 'fixed' as const,
          unit: 'millionTokens' as const,
        },
      ],
    });
    await catalog.replaceCatalog({
      models: [
        { id: 'claude-opus-5', pricing: cvcUnit(0.16), type: 'chat' },
        { id: 'gpt-5.6-luna', pricing: cvcUnit(0.0132), type: 'chat' },
        { id: 'unpriced', type: 'chat' },
      ],
      triggeredBy: 'test',
    });

    const byId = (list: { id: string; publishedBp: number | null }[]) =>
      Object.fromEntries(list.map((row) => [row.id, row.publishedBp]));

    const cvc = byId(await catalog.listCoefficients({ tokensPerUsd: 25_000_000 }));
    expect(cvc['claude-opus-5']).toBe(40_000);
    expect(cvc['gpt-5.6-luna']).toBe(3300);
    expect(cvc['unpriced']).toBeNull();

    // Providers without a published coefficient (OpenRouter) omit the rate.
    expect(byId(await catalog.listCoefficients())['claude-opus-5']).toBeNull();
  });

  it('never invents a chat model for an empty or partially synced catalog', async () => {
    const empty = await catalog.listAsProviderModels();
    expect(empty.filter((model) => model.type === 'chat')).toEqual([]);
    await catalog.replaceCatalog({
      models: [{ id: 'glm-5.3-flash', type: 'chat' }],
      triggeredBy: 'test',
    });
    const rows = await catalog.listAsProviderModels();
    expect(rows.filter((m) => m.type === 'chat').map((m) => m.id)).toEqual(['glm-5.3-flash']);
    expect(await catalog.listPricingRows()).not.toContainEqual(
      expect.objectContaining({ id: 'openrouter/auto' }),
    );
  });

  it('excludes aliases from the static fallback and preserves real model capabilities', async () => {
    const rows = await catalog.listAsProviderModels(
      async () =>
        [
          { id: 'openrouter/auto', type: 'chat' },
          { id: 'glm-5.3-flash', abilities: { functionCall: true }, type: 'chat' },
        ] as any,
    );
    expect(rows.filter((m) => m.type === 'chat')).toEqual([
      expect.objectContaining({
        id: 'glm-5.3-flash',
        abilities: expect.objectContaining({ functionCall: true }),
      }),
    ]);
  });

  describe('withCheapVibeCodeChatAbilities', () => {
    const rows = [
      { abilities: {}, id: 'glm-5.3-flash', type: 'chat' },
      { abilities: { reasoning: true }, id: 'mimo-v2.5', type: 'chat' },
      { abilities: {}, id: 'openrouter/auto', type: 'chat' },
      { abilities: {}, id: 'text-embedding-3-small', type: 'embedding' },
    ] as any;

    it('stamps tool calling and vision on every managed chat row', () => {
      const mapped = withCheapVibeCodeChatAbilities(rows, 'cheapvibecode');
      for (const id of ['glm-5.3-flash', 'mimo-v2.5']) {
        expect(mapped.find((m) => m.id === id)?.abilities).toMatchObject({
          functionCall: true,
          vision: true,
        });
      }
      // Existing flags survive. Legacy aliases and non-chat models are untouched.
      expect(mapped.find((m) => m.id === 'mimo-v2.5')?.abilities).toMatchObject({
        reasoning: true,
      });
      expect(mapped.find((m) => m.id === 'openrouter/auto')?.abilities).toEqual({});
      expect(mapped.find((m) => m.id === 'text-embedding-3-small')?.abilities).toEqual({});
    });

    it('leaves an OpenRouter-backed catalog untouched', () => {
      expect(withCheapVibeCodeChatAbilities(rows, 'openrouter')).toBe(rows);
    });
  });

  it.each([true, false])(
    'ignores old Auto rows (enabled=%s) immediately and retires them at sync',
    async (enabled) => {
      await db.insert(openrouterModelCatalog).values({
        id: 'openrouter/auto',
        enabled,
        payload: {},
        syncedAt: new Date(),
        type: 'chat',
      });
      expect(await catalog.listAsProviderModels()).not.toContainEqual(
        expect.objectContaining({ id: 'openrouter/auto' }),
      );
      expect(await catalog.listCoefficients()).not.toContainEqual(
        expect.objectContaining({ id: 'openrouter/auto' }),
      );
      await catalog.replaceCatalog({
        models: [{ id: 'aico/auto' }, { id: 'openrouter/auto' }, { id: 'real-model' }],
        triggeredBy: 'test',
      });
      expect((await catalog.listPricingRows()).map((r) => r.id).sort()).toEqual([
        'google/gemini-embedding-2',
        'gpt-4o-transcribe',
        'gpt-image-2',
        'gpt-image-2.5-flare',
        'gpt-image-2.5-sunburst',
        'gpt-image-2.6-flare',
        'gpt-image-2.6-sunburst',
        'kling-video-v3',
        'minimax-video-h3',
        'real-model',
      ]);
      expect((await catalog.listSyncRuns())[0].removedModelIds).toContain('openrouter/auto');
    },
  );

  it('QA M10: an admin-disabled model stays disabled after a one-sync absence upstream', async () => {
    await catalog.replaceCatalog({
      models: [
        { id: 'glm-5.3-flash', type: 'chat' },
        { id: 'real-model', type: 'chat' },
      ],
      triggeredBy: 'test',
    });
    await catalog.setModelsEnabled(['real-model'], false);

    // The vendor drops the model for one snapshot: it leaves the serving list…
    await catalog.replaceCatalog({
      models: [{ id: 'glm-5.3-flash', type: 'chat' }],
      triggeredBy: 'test',
    });
    expect(
      (await catalog.listAsProviderModels()).find((m) => m.id === 'real-model'),
    ).toBeUndefined();
    expect((await catalog.listPricingRows()).map((r) => r.id)).not.toContain('real-model');

    // …and when it returns upstream, the admin's disable decision survives.
    await catalog.replaceCatalog({
      models: [
        { id: 'glm-5.3-flash', type: 'chat' },
        { id: 'real-model', type: 'chat' },
      ],
      triggeredBy: 'test',
    });
    const models = await catalog.listAsProviderModels();
    expect(models.find((m) => m.id === 'real-model')?.enabled).toBe(false);
    expect(models.find((m) => m.id === 'glm-5.3-flash')?.enabled).toBe(true);
  });
});
