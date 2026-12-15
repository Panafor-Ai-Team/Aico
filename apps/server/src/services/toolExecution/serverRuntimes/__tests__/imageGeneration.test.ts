import { beforeEach, describe, expect, it, vi } from 'vitest';

import { imageGenerationRuntime } from '../imageGeneration';

// Narrow shape of the `callerContext` the runtime passes to every
// `*Router.createCaller`, just enough to type-check the spend-attribution
// assertions below without pulling in the full tRPC caller context type.
interface ImageCallerContext {
  spendOrigin?: {
    agentShare?: { agentId: string; shareId: string; visitorUserId: string };
    billingAgentId?: string;
    trigger?: string;
  };
}

const callerMocks = vi.hoisted(() => ({
  aiModel: vi.fn(function () {
    return {};
  }),
  aiProvider: vi.fn(function () {
    return {};
  }),
  generation: vi.fn(function () {
    return {};
  }),
  generationTopic: vi.fn(function () {
    return {};
  }),
  image: vi.fn(function (_ctx: ImageCallerContext) {
    return {};
  }),
}));

const billingMocks = vi.hoisted(() => ({
  getOrCreateUserWallet: vi.fn(),
}));

vi.mock('@/database/models/aicoBilling', () => ({
  AicoBillingModel: class {
    getOrCreateUserWallet = billingMocks.getOrCreateUserWallet;
  },
}));

vi.mock('@/server/routers/lambda/aiModel', () => ({
  aiModelRouter: { createCaller: callerMocks.aiModel },
}));
vi.mock('@/server/routers/lambda/aiProvider', () => ({
  aiProviderRouter: { createCaller: callerMocks.aiProvider },
}));
vi.mock('@/server/routers/lambda/generation', () => ({
  generationRouter: { createCaller: callerMocks.generation },
}));
vi.mock('@/server/routers/lambda/generationTopic', () => ({
  generationTopicRouter: { createCaller: callerMocks.generationTopic },
}));
vi.mock('@/server/routers/lambda/image', () => ({
  imageRouter: { createCaller: callerMocks.image },
}));

const factoryContext = {
  clientIp: '203.0.113.7',
  serverDB: {} as never,
  toolManifestMap: {},
  userId: 'user-1',
  workspaceId: 'workspace-1',
};

describe('imageGenerationRuntime', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    callerMocks.aiModel.mockReturnValue({});
    callerMocks.aiProvider.mockReturnValue({});
    callerMocks.generation.mockReturnValue({});
    callerMocks.generationTopic.mockReturnValue({});
    callerMocks.image.mockReturnValue({});
    billingMocks.getOrCreateUserWallet.mockResolvedValue({
      preferredBillingSource: 'personal',
      preferredOrganizationId: null,
    });
  });

  it('passes the request and workspace scope to every router caller', async () => {
    await imageGenerationRuntime.factory(factoryContext);

    const callerContext = {
      clientIp: '203.0.113.7',
      userId: 'user-1',
      workspaceId: 'workspace-1',
    };
    expect(callerMocks.aiModel).toHaveBeenCalledWith(callerContext);
    expect(callerMocks.aiProvider).toHaveBeenCalledWith(callerContext);
    expect(callerMocks.generation).toHaveBeenCalledWith(callerContext);
    expect(callerMocks.generationTopic).toHaveBeenCalledWith(callerContext);
    expect(callerMocks.image).toHaveBeenCalledWith(callerContext);
  });

  it('projects share attribution onto the image caller so visitor spend stays attributed', () => {
    imageGenerationRuntime.factory({
      serverDB: factoryContext.serverDB,
      agentShareVisitor: {
        agentId: 'agent-1',
        allowReadMemory: true,
        toolGrants: [{ identifier: 'lobe-image-generation' }],
        shareId: 'share-1',
        visitorUserId: 'visitor-1',
      },
      toolManifestMap: {},
      userId: 'creator-1',
    });

    const [callerContext] = callerMocks.image.mock.calls.at(-1)!;
    expect(callerContext.spendOrigin).toEqual({
      agentShare: { agentId: 'agent-1', shareId: 'share-1', visitorUserId: 'visitor-1' },
      trigger: 'agent_share',
    });
    // Permission fields of the runtime object must never leak into billing metadata.
    expect(callerContext.spendOrigin!.agentShare).not.toHaveProperty('allowReadMemory');
    expect(callerContext.spendOrigin!.agentShare).not.toHaveProperty('toolGrants');
  });

  it('carries the run root agent so generated images count toward that agent', () => {
    imageGenerationRuntime.factory({
      serverDB: factoryContext.serverDB,
      billingAgentId: 'agt_root',
      toolManifestMap: {},
      userId: 'user-1',
    });

    const [callerContext] = callerMocks.image.mock.calls.at(-1)!;
    expect(callerContext.spendOrigin).toEqual({ billingAgentId: 'agt_root' });
  });

  it('keeps share attribution, not the billing agent, for a share-visitor run', () => {
    imageGenerationRuntime.factory({
      serverDB: factoryContext.serverDB,
      agentShareVisitor: {
        agentId: 'agent-1',
        allowReadMemory: false,
        toolGrants: [{ identifier: 'lobe-image-generation' }],
        shareId: 'share-1',
        visitorUserId: 'visitor-1',
      },
      billingAgentId: 'agent-1',
      toolManifestMap: {},
      userId: 'creator-1',
    });

    const [callerContext] = callerMocks.image.mock.calls.at(-1)!;
    expect(callerContext.spendOrigin).not.toHaveProperty('billingAgentId');
  });

  it('omits spend attribution for a non-share run', () => {
    imageGenerationRuntime.factory(factoryContext);

    const [callerContext] = callerMocks.image.mock.calls.at(-1)!;
    expect(callerContext.spendOrigin).toBeUndefined();
  });

  it('preserves public agent visibility for generated image topics', async () => {
    const createTopic = vi.fn().mockResolvedValue('topic-1');
    callerMocks.generationTopic.mockReturnValue({ createTopic });
    callerMocks.aiProvider.mockReturnValue({
      getAiProviderRuntimeState: vi.fn().mockResolvedValue({
        enabledImageAiProviders: [{ id: 'openrouter', name: 'OpenRouter' }],
      }),
    });
    callerMocks.aiModel.mockReturnValue({
      getAiProviderModelList: vi.fn().mockResolvedValue([{ id: 'image-model-1' }]),
    });
    callerMocks.image.mockReturnValue({
      createImage: vi.fn().mockResolvedValue({
        data: {
          batch: { id: 'batch-1' },
          generations: [{ asyncTaskId: 'task-1', id: 'generation-1' }],
        },
        success: true,
      }),
    });

    const runtime = await imageGenerationRuntime.factory({
      ...factoryContext,
      agentVisibility: 'public',
    });

    const result = await runtime.generateImage({
      prompt: 'A shared workspace illustration',
      waitUntilComplete: false,
    });

    expect(result.success).toBe(true);
    expect(createTopic).toHaveBeenCalledWith({
      title: 'A shared workspace illustration',
      type: 'image',
      visibility: 'public',
    });
  });

  it('passes stored wallet billing into createImage', async () => {
    const createImage = vi.fn().mockResolvedValue({
      data: {
        batch: { id: 'batch-1' },
        generations: [{ asyncTaskId: 'task-1', id: 'generation-1' }],
      },
      success: true,
    });
    billingMocks.getOrCreateUserWallet.mockResolvedValue({
      preferredBillingSource: 'organization',
      preferredOrganizationId: 'org_9',
    });
    callerMocks.generationTopic.mockReturnValue({
      createTopic: vi.fn().mockResolvedValue('topic-1'),
    });
    callerMocks.aiProvider.mockReturnValue({
      getAiProviderRuntimeState: vi.fn().mockResolvedValue({
        enabledImageAiProviders: [{ id: 'openrouter', name: 'OpenRouter' }],
      }),
    });
    callerMocks.aiModel.mockReturnValue({
      getAiProviderModelList: vi.fn().mockResolvedValue([{ id: 'or-image' }]),
    });
    callerMocks.image.mockReturnValue({ createImage });

    const runtime = await imageGenerationRuntime.factory(factoryContext);

    await runtime.generateImage({
      prompt: 'Wallet-backed photo',
      waitUntilComplete: false,
    });

    expect(createImage).toHaveBeenCalledWith(
      expect.objectContaining({
        aicoBilling: { organizationId: 'org_9', source: 'organization' },
      }),
    );
  });

  it('preserves model descriptions and complete parameter schemas', async () => {
    callerMocks.aiProvider.mockReturnValue({
      getAiProviderRuntimeState: vi.fn().mockResolvedValue({
        enabledImageAiProviders: [{ id: 'openrouter', name: 'OpenRouter' }],
      }),
    });
    callerMocks.aiModel.mockReturnValue({
      getAiProviderModelList: vi.fn().mockResolvedValue([
        {
          description: 'A fast image generation and editing model.',
          displayName: 'Image Model 1',
          enabled: true,
          id: 'image-model-1',
          parameters: {
            prompt: { default: '' },
            resolution: {
              default: '1K',
              enum: ['512', '1K', '2K', '4K'],
            },
          },
          type: 'image',
        },
      ]),
    });

    const runtime = await imageGenerationRuntime.factory(factoryContext);

    const result = await runtime.listImageModels({ provider: 'openrouter' });

    expect(result.success).toBe(true);
    expect(result.content).toContain('Description: A fast image generation and editing model.');
    expect(result.state).toMatchObject({
      providers: [
        {
          models: [
            {
              description: 'A fast image generation and editing model.',
              parameters: {
                resolution: {
                  enum: ['512', '1K', '2K', '4K'],
                },
              },
            },
          ],
        },
      ],
    });
  });

  it('does not list models hidden for the current user', async () => {
    callerMocks.aiProvider.mockReturnValue({
      getAiProviderRuntimeState: vi.fn().mockResolvedValue({
        enabledImageAiProviders: [{ id: 'openrouter', name: 'OpenRouter' }],
        hiddenBuiltinModels: [{ id: 'hidden-image', providerId: 'openrouter' }],
      }),
    });
    callerMocks.aiModel.mockReturnValue({
      getAiProviderModelList: vi.fn(async ({ limit }: { limit?: number }) => {
        const models = [{ id: 'hidden-image' }, { id: 'visible-image' }];
        return typeof limit === 'number' ? models.slice(0, limit) : models;
      }),
    });

    const runtime = await imageGenerationRuntime.factory(factoryContext);

    const result = await runtime.listImageModels({ limit: 1, provider: 'openrouter' });

    expect(result).toMatchObject({
      state: {
        providers: [{ id: 'openrouter', models: [{ id: 'visible-image' }] }],
        totalModels: 1,
      },
      success: true,
    });
  });

  it('omits unmanaged image providers from the chat tool list', async () => {
    callerMocks.aiProvider.mockReturnValue({
      getAiProviderRuntimeState: vi.fn().mockResolvedValue({
        enabledImageAiProviders: [
          { id: 'google', name: 'Google' },
          { id: 'cheapvibecode', name: 'CheapVibeCode' },
          { id: 'openrouter', name: 'OpenRouter' },
          { id: 'aico', name: 'Aico' },
        ],
      }),
    });
    callerMocks.aiModel.mockReturnValue({
      getAiProviderModelList: vi
        .fn()
        .mockImplementation(async ({ id }: { id: string }) => [{ id: `${id}-image` }]),
    });

    const runtime = await imageGenerationRuntime.factory(factoryContext);
    const result = await runtime.listImageModels({});

    expect(result).toMatchObject({
      state: {
        providers: [
          { id: 'cheapvibecode', models: [{ id: 'cheapvibecode-image' }], name: 'PanaChat' },
          { id: 'openrouter', models: [{ id: 'openrouter-image' }], name: 'PanaChat' },
          { id: 'aico', models: [{ id: 'aico-image' }], name: 'PanaChat' },
        ],
        totalModels: 3,
      },
      success: true,
    });
  });

  it('does not list models from a disabled provider', async () => {
    const getAiProviderModelList = vi.fn();
    callerMocks.aiModel.mockReturnValue({ getAiProviderModelList });
    callerMocks.aiProvider.mockReturnValue({
      getAiProviderRuntimeState: vi.fn().mockResolvedValue({
        enabledImageAiProviders: [{ id: 'openrouter', name: 'OpenRouter' }],
      }),
    });

    const runtime = await imageGenerationRuntime.factory(factoryContext);

    const result = await runtime.listImageModels({ provider: 'google' });

    expect(result).toMatchObject({
      state: { providers: [], totalModels: 0 },
      success: true,
    });
    expect(getAiProviderModelList).not.toHaveBeenCalled();
  });
});
