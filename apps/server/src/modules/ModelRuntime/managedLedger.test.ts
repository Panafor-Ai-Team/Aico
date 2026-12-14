// @vitest-environment node
import type * as BusinessConst from '@lobechat/business-const';
import type { ModelRuntimeHooks } from '@lobechat/model-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LobeChatDatabase } from '@/database/type';
import type * as ManagedPolicyModule from '@/server/services/aico/managedPolicy';

import { initModelRuntimeFromDB } from './index';

const h = vi.hoisted(() => ({
  authorize: vi.fn(),
  billingHooks: undefined as ModelRuntimeHooks | undefined,
  createManagedBillingHooks: vi.fn(),
  gate: vi.fn(),
  getAiProviderById: vi.fn(),
  order: [] as string[],
  releaseTrialRequest: vi.fn(),
  tracingHooks: undefined as ModelRuntimeHooks | undefined,
}));

vi.mock('@lobechat/business-const', async (importOriginal) => ({
  ...(await importOriginal<typeof BusinessConst>()),
  MANAGED_PROVIDER_ID: 'cheapvibecode',
}));

vi.mock('@/database/models/aicoBilling', () => ({
  AicoBillingModel: class {
    releaseTrialRequest = h.releaseTrialRequest;
  },
}));

vi.mock('@/database/models/aiProvider', () => ({
  AiProviderModel: class {
    getAiProviderById = h.getAiProviderById;
  },
}));

vi.mock('@/business/server/model-runtime', () => ({
  getBusinessModelRuntimeHooks: () => undefined,
}));

vi.mock('@/server/services/llmGenerationTracing/hook', () => ({
  createLLMGenerationTracingHook: () => h.tracingHooks,
}));

vi.mock('@/server/services/openrouter/keyService', () => ({
  AicoOpenRouterKeyService: class {
    decryptKey = async () => 'decrypted';
  },
}));

vi.mock('@/server/services/aico/ledger/gate', () => ({
  assertManagedTrafficAllowed: h.gate,
}));

vi.mock('@/server/services/aico/ledger/managedBillingHooks', () => ({
  createManagedBillingHooks: h.createManagedBillingHooks,
}));

vi.mock('@/server/services/aico/managedPolicy', async (importOriginal) => {
  const actual = await importOriginal<typeof ManagedPolicyModule>();
  class AicoManagedPolicy extends actual.AicoManagedPolicy {
    authorize = h.authorize as never;
  }
  return { ...actual, AicoManagedPolicy };
});

const db = {} as LobeChatDatabase;
const managedOptions = { billingContext: { source: 'personal' }, modelId: 'glm-5.3-flash' };

beforeEach(() => {
  vi.clearAllMocks();
  h.order = [];
  h.getAiProviderById.mockResolvedValue({ keyVaults: {}, settings: {} });
  h.gate.mockResolvedValue({ authoritative: true, mode: 'enforce', sharedKey: null });
  h.authorize.mockResolvedValue({
    apiKey: 'sk-subject',
    billing: { source: 'personal' },
    userId: 'u1',
  });
  h.billingHooks = {
    beforeChat: vi.fn(async () => {
      h.order.push('billing');
    }),
  };
  h.tracingHooks = {
    beforeChat: vi.fn(async () => {
      h.order.push('tracing');
    }),
  };
  h.createManagedBillingHooks.mockImplementation(() => h.billingHooks);
});

describe('initModelRuntimeFromDB usage ledger wiring', () => {
  it('propagates a ledger gate refusal before authorizing', async () => {
    h.gate.mockRejectedValue(new Error('PLATFORM_CAPACITY_EXHAUSTED:paused'));

    await expect(
      initModelRuntimeFromDB(db, 'u1', 'aico', undefined, managedOptions),
    ).rejects.toThrow('PLATFORM_CAPACITY_EXHAUSTED:paused');
    expect(h.authorize).not.toHaveBeenCalled();
    expect(h.createManagedBillingHooks).not.toHaveBeenCalled();
  });

  it('builds billing hooks from the authorization and runs them before tracing', async () => {
    const runtime = await initModelRuntimeFromDB(db, 'u1', 'aico', undefined, managedOptions);

    expect(h.createManagedBillingHooks).toHaveBeenCalledWith(
      expect.objectContaining({
        authorized: expect.objectContaining({ userId: 'u1' }),
        gate: { authoritative: true, mode: 'enforce', sharedKey: null },
      }),
    );

    const hooks = (runtime as unknown as { _hooks: ModelRuntimeHooks })._hooks;
    await hooks.beforeChat!({ messages: [], model: 'glm-5.3-flash', temperature: 0 });
    expect(h.order).toEqual(['billing', 'tracing']);
  });

  it('does not touch the ledger for a non-managed provider', async () => {
    // No OpenAI key is configured here; only the ledger calls matter.
    await initModelRuntimeFromDB(db, 'u1', 'openai').catch(() => null);

    expect(h.gate).not.toHaveBeenCalled();
    expect(h.createManagedBillingHooks).not.toHaveBeenCalled();
  });
});

describe('image generation upstream selection', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const captureImageRequests = () => {
    const requests: Request[] = [];
    const nativeFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
      // The SDK checks local FormData support using a data URI before editing.
      if (url === 'data:,') return nativeFetch(url, init);
      requests.push(new Request(url, init));
      return Response.json({ data: [{ b64_json: 'aW1hZ2U=' }] });
    });
    return requests;
  };

  it.each([
    ['openrouter', 'gpt-image-2', '2048x1152'],
    ['aico', 'gpt-image-2.5-sunburst', '2160x3840'],
    ['cheapvibecode', 'gpt-image-2.5-flare', 'auto'],
    ['cheapvibecode', 'gpt-image-2.6-flare', '1536x1024'],
    ['cheapvibecode', 'gpt-image-2.6-sunburst', '1024x1536'],
  ])('uses the managed CVC Images API for %s/%s', async (slot, model, size) => {
    vi.stubEnv('OPENROUTER_API_KEY', '');
    vi.stubEnv('CHEAPVIBECODE_PROXY_URL', 'https://cvc.example.test/v1');
    h.getAiProviderById.mockResolvedValue({
      keyVaults: { baseURL: 'https://personal.example.test/v1' },
    });
    const requests = captureImageRequests();
    const runtime = await initModelRuntimeFromDB(db, 'u1', slot, undefined, {
      billingContext: { source: 'personal' },
      modelId: model,
    });
    const result = await runtime.createImage({
      model,
      params: { prompt: 'a bird', quality: 'medium', size },
    });

    expect(result?.imageUrl).toBe('data:image/png;base64,aW1hZ2U=');
    expect(h.getAiProviderById).toHaveBeenCalledWith('cheapvibecode', expect.any(Function));
    expect(requests.map((request) => request.url)).toEqual([
      'https://cvc.example.test/v1/images/generations',
    ]);
    expect(requests[0].headers.get('authorization')).toBe('Bearer sk-subject');
    expect(await requests[0].json()).toEqual({
      model,
      prompt: 'a bird',
      quality: 'medium',
      ...(size === 'auto' ? {} : { size }),
    });
  });

  it.each(['gpt-image-2', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'])(
    'sends a reference image and portrait dimensions to CVC for %s',
    async (model) => {
      vi.stubEnv('CHEAPVIBECODE_PROXY_URL', 'https://cvc.example.test/v1');
      const requests = captureImageRequests();
      const runtime = await initModelRuntimeFromDB(db, 'u1', 'openrouter', undefined, {
        billingContext: { source: 'personal' },
        modelId: model,
      });
      await runtime.createImage({
        model,
        params: {
          imageUrls: ['data:image/png;base64,aW1hZ2U='],
          prompt: 'make it taller',
          quality: 'high',
          size: '1024x1536',
        },
      });

      expect(requests.map((request) => request.url)).toEqual([
        'https://cvc.example.test/v1/images/edits',
      ]);
      const form = await requests[0].formData();
      expect(form.get('model')).toBe(model);
      expect(form.get('size')).toBe('1024x1536');
      expect(form.get('quality')).toBe('high');
      expect(form.get('image')).toMatchObject({ size: 5, type: 'image/png' });
    },
  );

  it('keeps an explicit BYOK image endpoint and credential', async () => {
    h.getAiProviderById.mockResolvedValue({
      keyVaults: { apiKey: 'personal-test-key', baseURL: 'https://personal.example.test/v1' },
    });
    const requests = captureImageRequests();
    const runtime = await initModelRuntimeFromDB(db, 'u1', 'openai');
    await runtime.createImage({ model: 'gpt-image-2', params: { prompt: 'a bird' } });

    expect(requests.map((request) => request.url)).toEqual([
      'https://personal.example.test/v1/images/generations',
    ]);
    expect(requests[0].headers.get('authorization')).toBe('Bearer personal-test-key');
    expect(h.authorize).not.toHaveBeenCalled();
  });
});

describe('initModelRuntimeFromDB trial reservation (AICO-P1-010)', () => {
  const reserved = {
    apiKey: 'sk-subject',
    billing: { source: 'personal' },
    trialRequestReserved: true,
    userId: 'u1',
  };

  it('gives the reserved trial unit back when the runtime cannot be built', async () => {
    h.authorize.mockResolvedValue(reserved);
    h.createManagedBillingHooks.mockImplementation(() => {
      throw new Error('hooks failed');
    });
    h.releaseTrialRequest.mockResolvedValue(undefined);

    await expect(
      initModelRuntimeFromDB(db, 'u1', 'aico', undefined, managedOptions),
    ).rejects.toThrow('hooks failed');
    expect(h.releaseTrialRequest).toHaveBeenCalledExactlyOnceWith('u1');
  });

  it('keeps the reservation once the runtime exists', async () => {
    h.authorize.mockResolvedValue(reserved);

    await initModelRuntimeFromDB(db, 'u1', 'aico', undefined, managedOptions);

    expect(h.releaseTrialRequest).not.toHaveBeenCalled();
  });

  it('releases nothing when no trial unit was reserved', async () => {
    h.createManagedBillingHooks.mockImplementation(() => {
      throw new Error('hooks failed');
    });

    await expect(
      initModelRuntimeFromDB(db, 'u1', 'aico', undefined, managedOptions),
    ).rejects.toThrow('hooks failed');
    expect(h.releaseTrialRequest).not.toHaveBeenCalled();
  });

  it('surfaces the original error even if giving the unit back fails', async () => {
    h.authorize.mockResolvedValue(reserved);
    h.createManagedBillingHooks.mockImplementation(() => {
      throw new Error('hooks failed');
    });
    h.releaseTrialRequest.mockRejectedValue(new Error('db down'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(
      initModelRuntimeFromDB(db, 'u1', 'aico', undefined, managedOptions),
    ).rejects.toThrow('hooks failed');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
