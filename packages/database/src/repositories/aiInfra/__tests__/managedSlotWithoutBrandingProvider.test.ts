import type * as BusinessConst from '@lobechat/business-const';
import { fetchOpenRouterModels } from '@lobechat/model-runtime';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '../../../core/getTestDB';
import { OpenRouterModelCatalogModel } from '../../../models/openrouterModelCatalog';
import { openrouterModelCatalog } from '../../../schemas';
import type { LobeChatDatabase } from '../../../type';

// An unconfigured brand still presents separate generation and embedding providers.
vi.mock('@lobechat/business-const', async (importOriginal) => ({
  ...(await importOriginal<typeof BusinessConst>()),
  BRANDING_PROVIDER: 'official',
  MANAGED_PROVIDER_ID: 'cheapvibecode',
}));

vi.mock('@lobechat/model-runtime', () => ({
  fetchOpenRouterModels: vi.fn().mockRejectedValue(new Error('must not bootstrap')),
}));

vi.mock('@lobechat/business-model-bank/model-config', async () => {
  const { LOBE_DEFAULT_MODEL_LIST } = await import('model-bank');
  return { loadModels: vi.fn().mockResolvedValue(LOBE_DEFAULT_MODEL_LIST) };
});

let db: LobeChatDatabase;

const seedCatalog = async () => {
  await new OpenRouterModelCatalogModel(db).replaceCatalog({
    models: [{ id: 'claude-fable-5', type: 'chat' } as any],
    triggeredBy: 'test',
  });
};

const createRepo = async () => {
  const { __resetUsageMultiplierCache, AiInfraRepos } = await import('../index');
  __resetUsageMultiplierCache();
  return new AiInfraRepos(db, 'test-user-id', {
    cheapvibecode: { enabled: true },
    openrouter: { enabled: true },
  });
};

beforeEach(async () => {
  db = await getTestDB();
  await db.delete(openrouterModelCatalog);
  vi.restoreAllMocks();
}, 30_000);

describe('managed catalogs when BRANDING_PROVIDER is not configured', () => {
  it('lists only Gemini embeddings on OpenRouter even with stale preferences', async () => {
    const repo = await createRepo();
    await seedCatalog();
    vi.spyOn(repo.aiModelModel, 'getModelListByProviderId').mockResolvedValue([
      { enabled: true, id: 'openai/gpt-4o', providerId: 'openrouter', type: 'chat' } as any,
      {
        enabled: true,
        id: 'openai/text-embedding-3-small',
        providerId: 'openrouter',
        type: 'embedding',
      } as any,
    ]);
    const models = await repo.getAiProviderModelList('openrouter');
    expect(models.map(({ type, id }) => [type, id])).toEqual([
      ['embedding', 'google/gemini-embedding-2'],
    ]);
    expect(await repo.getAiProviderModelList('cheapvibecode', { type: 'embedding' })).toEqual([]);
    expect(fetchOpenRouterModels).not.toHaveBeenCalled();
  });

  it('keeps the managed list concrete before sync and after old user preferences are merged', async () => {
    const repo = await createRepo();
    const list = await repo.getAiProviderModelList('cheapvibecode', {
      enabled: true,
      type: 'chat',
    });
    expect(list.map((m) => m.id)).toContain('glm-5.3-flash');
    expect(list.map((m) => m.id)).not.toContain('openrouter/auto');
    await seedCatalog();
    const stale = {
      id: 'openrouter/auto',
      enabled: true,
      providerId: 'cheapvibecode',
      type: 'chat',
    } as any;
    vi.spyOn(repo.aiModelModel, 'getModelListByProviderId').mockResolvedValue([stale]);
    vi.spyOn(repo.aiModelModel, 'getAllModels').mockResolvedValue([stale]);
    expect((await repo.getAiProviderModelList('cheapvibecode')).map((m) => m.id)).not.toContain(
      stale.id,
    );
    expect((await repo.getEnabledModels(false)).map((m) => m.id)).not.toContain(stale.id);
  });

  it('lists the CVC image generators before the first sync', async () => {
    const repo = await createRepo();
    const models = await repo.getAiProviderModelList('cheapvibecode', {
      enabled: true,
      type: 'image',
    });

    expect(models.map((model) => model.id).sort()).toEqual([
      'gpt-image-2',
      'gpt-image-2.5-flare',
      'gpt-image-2.5-sunburst',
      'gpt-image-2.6-flare',
      'gpt-image-2.6-sunburst',
    ]);
    expect(fetchOpenRouterModels).not.toHaveBeenCalled();
  });

  it('serves the admin-managed catalog, not the static OpenRouter list', async () => {
    await seedCatalog();
    const repo = await createRepo();

    const models = (await (repo as any).fetchBuiltinModels('cheapvibecode')) as { id: string }[];
    const ids = new Set(models.map((m) => m.id));

    expect(ids.has('claude-fable-5')).toBe(true);
    expect(ids.has('openai/gpt-4o')).toBe(false);
  });

  it('drops a user override for a model the managed catalog does not carry', async () => {
    await seedCatalog();
    const repo = await createRepo();
    // Left behind by toggling the static OpenRouter list: the live gateway has
    // no such model, so offering it would only produce failed requests.
    vi.spyOn(repo.aiModelModel, 'getModelListByProviderId').mockResolvedValue([
      {
        enabled: true,
        id: 'deepseek/deepseek-r1',
        providerId: 'cheapvibecode',
        type: 'chat',
      } as any,
    ]);

    const ids = new Set((await repo.getAiProviderModelList('cheapvibecode')).map((m) => m.id));

    expect(ids.has('claude-fable-5')).toBe(true);
    expect(ids.has('deepseek/deepseek-r1')).toBe(false);
  });

  it('excludes platform-disabled catalog models even when a user row enables them', async () => {
    const catalog = new OpenRouterModelCatalogModel(db);
    await catalog.replaceCatalog({
      models: [
        { id: 'claude-fable-5', type: 'chat' } as any,
        { id: 'glm-5.3-flash', type: 'chat' } as any,
      ],
      triggeredBy: 'test',
    });
    await catalog.setModelsEnabled(['claude-fable-5'], false);

    const repo = await createRepo();
    const staleUserOverride = {
      enabled: true,
      id: 'claude-fable-5',
      providerId: 'cheapvibecode',
      type: 'chat',
    } as any;
    vi.spyOn(repo.aiModelModel, 'getModelListByProviderId').mockResolvedValue([staleUserOverride]);
    vi.spyOn(repo.aiModelModel, 'getAllModels').mockResolvedValue([staleUserOverride]);

    const providerModels = await repo.getAiProviderModelList('cheapvibecode');
    const enabledModels = await repo.getEnabledModels(true);

    expect(providerModels.map((m) => m.id)).toContain('glm-5.3-flash');
    expect(providerModels.map((m) => m.id)).not.toContain('claude-fable-5');
    expect(enabledModels.map((m) => m.id)).toContain('glm-5.3-flash');
    expect(enabledModels.map((m) => m.id)).not.toContain('claude-fable-5');
  });
});
