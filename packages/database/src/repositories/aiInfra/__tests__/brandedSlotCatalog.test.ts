import type * as BusinessConst from '@lobechat/business-const';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '../../../core/getTestDB';
import { OpenRouterModelCatalogModel } from '../../../models/openrouterModelCatalog';
import { openrouterModelCatalog } from '../../../schemas';
import type { LobeChatDatabase } from '../../../type';

// Legacy installations may still have the original branding provider configured.
vi.mock('@lobechat/business-const', async (importOriginal) => ({
  ...(await importOriginal<typeof BusinessConst>()),
  BRANDING_PROVIDER: 'openrouter',
  MANAGED_PROVIDER_ID: 'cheapvibecode',
}));

// The bootstrap path must never be reached for a non-OpenRouter gateway; if it
// is, this rejection surfaces as a static fallback instead of the catalog.
vi.mock('@lobechat/model-runtime', () => ({
  fetchOpenRouterModels: vi.fn().mockRejectedValue(new Error('must not bootstrap')),
}));

vi.mock('@lobechat/business-model-bank/model-config', async () => {
  const { LOBE_DEFAULT_MODEL_LIST } = await import('model-bank');
  return { loadModels: vi.fn().mockResolvedValue(LOBE_DEFAULT_MODEL_LIST) };
});

let db: LobeChatDatabase;

beforeEach(async () => {
  db = await getTestDB();
  await db.delete(openrouterModelCatalog);
  vi.restoreAllMocks();
}, 30_000);

describe('the branded provider slot while another gateway is live', () => {
  it('retains switches and reasoning preferences without hoisting stale Panaken snapshots', async () => {
    vi.stubEnv('AICO_PANAKEN', '1');
    try {
      const { AiInfraRepos } = await import('../index');
      const providerId = 'cheapvibecode';
      const repo = new AiInfraRepos(db, 'test-user-id', { cheapvibecode: { enabled: true } });
      const pricing = {
        units: [{ name: 'textInput', rate: 0.3, strategy: 'fixed', unit: 'millionTokens' }],
      } as const;
      const catalog = new OpenRouterModelCatalogModel(db);
      await catalog.replaceCatalog({
        models: [
          {
            catalogOrder: 2,
            company: 'Anthropic',
            displayName: 'Opus',
            id: 'opus',
            pricing: { units: [...pricing.units] },
            type: 'chat',
          },
          { catalogOrder: 1, company: 'OpenAI', id: 'gpt', type: 'chat' },
          { catalogOrder: 0, company: 'Anthropic', id: 'sonnet', type: 'chat' },
          { catalogOrder: 3, company: 'Anthropic', id: 'disabled', type: 'chat' },
        ],
        triggeredBy: 'test',
      });
      await catalog.setModelsEnabled(['disabled'], false);
      const config = { chatConfig: { reasoningEffort: 'high' as const } };
      const saved = [
        {
          abilities: { vision: true },
          config,
          displayName: 'Old',
          enabled: true,
          id: 'opus',
          pricing: { units: [] },
          providerId,
          sort: 0,
          type: 'chat' as const,
        },
        { enabled: false, id: 'gpt', providerId, type: 'chat' as const },
        { enabled: true, id: 'disabled', providerId, type: 'chat' as const },
      ];
      vi.spyOn(repo.aiModelModel, 'getModelListByProviderId').mockResolvedValue(saved);
      vi.spyOn(repo.aiModelModel, 'getAllModels').mockResolvedValue(
        saved as Awaited<ReturnType<typeof repo.aiModelModel.getAllModels>>,
      );
      vi.spyOn(repo, 'getAiProviderList').mockResolvedValue([
        { enabled: true, id: providerId },
      ] as Awaited<ReturnType<typeof repo.getAiProviderList>>);
      const list = await repo.getAiProviderModelList(providerId, { type: 'chat' });
      expect(list.map((m) => m.id)).toEqual(['sonnet', 'opus', 'gpt']);
      expect(list[2].enabled).toBe(false);
      const enabled = await repo.getEnabledModels();
      expect(enabled.map((m) => m.id)).toEqual(['sonnet', 'opus']);
      for (const opus of [list[1], enabled[1]]) {
        expect(opus).toMatchObject({ config, displayName: 'Opus', pricing });
        expect(opus.abilities?.vision).not.toBe(true);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('serves the synced catalog, not the slot name’s static model bank', async () => {
    const { __resetUsageMultiplierCache, AiInfraRepos } = await import('../index');
    __resetUsageMultiplierCache();

    await new OpenRouterModelCatalogModel(db).replaceCatalog({
      // A CheapVibeCode-shaped row: bare id, no vendor prefix.
      models: [{ id: 'glm-5.3-flash', type: 'chat' } as any],
      triggeredBy: 'test',
    });

    const repo = new AiInfraRepos(db, 'test-user-id', {
      cheapvibecode: { enabled: true },
      openrouter: { enabled: true },
    });

    const models = (await (repo as any).fetchBuiltinModels('cheapvibecode')) as { id: string }[];
    const ids = new Set(models.map((m) => m.id));

    // Keying this on the gateway id alone made the branded page fall through to
    // the static OpenRouter snapshot — users saw GPT-4o and Claude Opus 4.5 at
    // OpenRouter prices while every request went to CheapVibeCode.
    expect(ids.has('glm-5.3-flash')).toBe(true);
    expect(ids.has('openai/gpt-4o')).toBe(false);
    expect(ids.has('openrouter/auto')).toBe(false);
    const embeddings = await repo.getAiProviderModelList('openrouter');
    expect(embeddings.map((model) => model.id)).toEqual(['google/gemini-embedding-2']);
  });
});
