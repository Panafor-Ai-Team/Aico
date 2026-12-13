// @vitest-environment node
import type * as BusinessConstModule from '@lobechat/business-const';
import { ModelRuntime } from '@lobechat/model-runtime';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { initEmbeddingRuntimeFromDB } from './index';

const mocks = vi.hoisted(() => ({
  env: { AICO_EMBEDDING_OPENROUTER_API_KEY: 'sk-or-test' as string | undefined },
  managed: { id: 'cheapvibecode' as string },
  policy: { isManaged: vi.fn(() => true), resolve: vi.fn(() => 'cheapvibecode') },
}));

vi.mock('@/envs/aico', () => ({ aicoEnv: mocks.env }));
vi.mock('@lobechat/business-const', async (importOriginal) => ({
  ...(await importOriginal<typeof BusinessConstModule>()),
  get MANAGED_PROVIDER_ID() {
    return mocks.managed.id;
  },
}));
vi.mock('@/server/services/llmGenerationTracing/hook', () => ({
  createLLMGenerationTracingHook: vi.fn(),
}));
vi.mock('@/server/services/aico/ledger/gate', () => ({ assertManagedTrafficAllowed: vi.fn() }));
vi.mock('@/database/models/aiProvider', () => ({
  AiProviderModel: class {
    getAiProviderById = vi.fn(async () => ({ keyVaults: {} }));
  },
}));

const db = {} as any;

describe('initEmbeddingRuntimeFromDB', () => {
  beforeEach(() => {
    mocks.env.AICO_EMBEDDING_OPENROUTER_API_KEY = 'sk-or-test';
    mocks.managed.id = 'cheapvibecode';
  });

  it('uses the dedicated OpenRouter key instead of the CVC-rewritten managed runtime', async () => {
    const spy = vi.spyOn(ModelRuntime, 'createProviderRuntime');

    const runtime = await initEmbeddingRuntimeFromDB(db, 'user-1', 'openrouter');

    expect(runtime).toBeInstanceOf(ModelRuntime);
    expect(spy).toHaveBeenCalledWith(
      'openrouter',
      expect.objectContaining({ apiKey: 'sk-or-test' }),
    );
    spy.mockRestore();
  });

  it('rejects other managed embeddings before creating a runtime', async () => {
    const create = vi.spyOn(ModelRuntime, 'createProviderRuntime');
    await expect(
      initEmbeddingRuntimeFromDB(db, 'user-1', 'openrouter', undefined, {
        modelId: 'openai/text-embedding-3-small',
      }),
    ).rejects.toThrow('google/gemini-embedding-2');
    expect(create).not.toHaveBeenCalled();
    create.mockRestore();
  });

  it('fails clearly when no dedicated key is configured', async () => {
    mocks.env.AICO_EMBEDDING_OPENROUTER_API_KEY = undefined;

    await expect(initEmbeddingRuntimeFromDB(db, 'user-1', 'openrouter')).rejects.toThrow(
      'EMBEDDING_PROVIDER_NOT_CONFIGURED',
    );
  });
});
