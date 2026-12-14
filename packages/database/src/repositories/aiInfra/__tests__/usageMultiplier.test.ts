import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '../../../core/getTestDB';
import { OpenRouterModelCatalogModel } from '../../../models/openrouterModelCatalog';
import { openrouterModelCatalog, platformModelMultiplierOverrides } from '../../../schemas';
import type { LobeChatDatabase } from '../../../type';
import { __resetUsageMultiplierCache, AiInfraRepos } from '../index';

// Keep the bootstrap sync off the network: this suite is about the serve path.
vi.mock('@lobechat/model-runtime', () => ({
  fetchOpenRouterModels: vi.fn().mockRejectedValue(new Error('offline')),
}));

vi.mock('@lobechat/business-model-bank/model-config', async () => {
  const { LOBE_DEFAULT_MODEL_LIST } = await import('model-bank');
  return { loadModels: vi.fn().mockResolvedValue(LOBE_DEFAULT_MODEL_LIST) };
});

let db: LobeChatDatabase;
let repo: AiInfraRepos;

const rate = (models: { id: string; pricing?: { units?: any[] } }[], id: string) =>
  (models.find((m) => m.id === id)?.pricing?.units?.[0] as { rate: number } | undefined)?.rate;

beforeEach(async () => {
  db = await getTestDB();
  await db.delete(openrouterModelCatalog);
  vi.restoreAllMocks();
  __resetUsageMultiplierCache();
  repo = new AiInfraRepos(db, 'test-user-id', {
    cheapvibecode: { enabled: true },
    openrouter: { enabled: true },
  });
}, 30_000);

describe('π yield — raw catalog prices on the model serve path', () => {
  it('reads the local fallback without fetching the OpenRouter catalog', async () => {
    const { fetchOpenRouterModels } = await import('@lobechat/model-runtime');
    vi.mocked(fetchOpenRouterModels).mockClear();
    await Promise.all([
      repo['fetchBuiltinModels']('openrouter'),
      repo['fetchBuiltinModels']('cheapvibecode'),
    ]);
    expect(fetchOpenRouterModels).not.toHaveBeenCalled();
  });

  it('falls back to bundled chat models if only the retired router remains in storage', async () => {
    await db.insert(openrouterModelCatalog).values({
      enabled: true,
      id: 'openrouter/auto',
      payload: {},
      syncedAt: new Date(),
      type: 'chat',
    });

    const models = await repo['fetchBuiltinModels']('cheapvibecode');
    const ids = models?.map((model) => model.id);
    expect(ids).toContain('glm-5.3-flash');
    expect(ids).not.toContain('openrouter/auto');
  });

  it('serves catalog prices without platform markup (margin is at top-up)', async () => {
    await new OpenRouterModelCatalogModel(db).replaceCatalog({
      models: [
        {
          id: 'gpt-test',
          payload: {
            // The raw OpenRouter JSON carries its own pricing shape — it must not
            // survive the spread into a client-visible response.
            pricing: { completion: '0.00002', prompt: '0.00001' },
          },
          pricing: {
            units: [{ name: 'textInput', rate: 3, strategy: 'fixed', unit: 'millionTokens' }],
          },
          type: 'chat',
        } as any,
      ],
      triggeredBy: 'test',
    });

    const models = (await (repo as any).fetchBuiltinModels('cheapvibecode')) as any[];

    expect(rate(models, 'gpt-test')).toBeCloseTo(3, 10);
    expect(models.find((m) => m.id === 'gpt-test')).not.toHaveProperty('pricing.prompt');
  });

  it('serves the static model-bank fallback at raw rates too', async () => {
    vi.spyOn(repo as any, 'getModelBankModels').mockResolvedValue([
      {
        id: 'fallback-model',
        pricing: {
          units: [{ name: 'textInput', rate: 2, strategy: 'fixed', unit: 'millionTokens' }],
        },
        providerId: 'cheapvibecode',
        type: 'chat',
      },
    ]);

    const models = (await (repo as any).fetchBuiltinModels('cheapvibecode')) as any[];

    expect(rate(models, 'fallback-model')).toBeCloseTo(2, 10);
  });
});

describe('per-model coefficients on the serve path', () => {
  const MODEL_ID = 'override-ignored-model';

  beforeEach(async () => {
    await db
      .delete(platformModelMultiplierOverrides)
      .where(eq(platformModelMultiplierOverrides.modelId, MODEL_ID));
  });

  it('ignores a stored admin override: catalog coefficient alone is served', async () => {
    await db.insert(platformModelMultiplierOverrides).values({
      modelId: MODEL_ID,
      multiplierBp: 40_000,
      providerId: 'cheapvibecode',
    });
    await new OpenRouterModelCatalogModel(db).replaceCatalog({
      models: [
        {
          id: MODEL_ID,
          pricing: {
            units: [{ name: 'textInput', rate: 0.16, strategy: 'fixed', unit: 'millionTokens' }],
          },
          type: 'chat',
        } as any,
      ],
      triggeredBy: 'test',
    });

    const models = (await (repo as any).fetchBuiltinModels('cheapvibecode')) as any[];

    expect(rate(models, MODEL_ID)).toBeCloseTo(0.16, 10);
  });
});
