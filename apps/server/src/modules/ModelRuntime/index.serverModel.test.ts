// @vitest-environment node
import { SERVER_DEFAULT_HETEROGENEOUS_AGENT_TYPES } from '@lobechat/heterogeneous-agents';
import { describe, expect, it, vi } from 'vitest';

import {
  describeServerDefaultHeterogeneousModel,
  getServerDefaultHeterogeneousModels,
  resolveServerDefaultHeterogeneousModel,
  resolveServerModel,
} from './index';

const getServerGlobalConfig = vi.hoisted(() => vi.fn());

vi.mock('@/server/globalConfig', () => ({
  getServerAiProviderConfig: async (provider: string) =>
    (await getServerGlobalConfig()).aiProvider[provider],
}));

describe('resolveServerModel', () => {
  it('accepts only an enabled deployment-owned chat model', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        openai: {
          enabled: true,
          serverModelLists: [
            { enabled: true, id: 'gpt-server', type: 'chat' },
            { enabled: false, id: 'gpt-disabled', type: 'chat' },
          ],
        },
      },
    });

    await expect(resolveServerModel('openai', 'gpt-server')).resolves.toEqual({
      model: 'gpt-server',
      provider: 'openai',
    });
    await expect(resolveServerModel('openai', 'gpt-disabled')).rejects.toThrow(
      'selected server model is not available',
    );
  });

  it('preserves a deployment-owned model mapping', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        azure: {
          enabled: true,
          serverModelLists: [
            {
              config: { deploymentName: 'prod-gpt' },
              enabled: true,
              id: 'gpt-4o',
              type: 'chat',
            },
          ],
        },
      },
    });

    await expect(resolveServerModel('azure', 'gpt-4o')).resolves.toEqual({
      deploymentName: 'prod-gpt',
      model: 'gpt-4o',
      provider: 'azure',
    });
  });
});

describe('getServerDefaultHeterogeneousModels', () => {
  it('discovers and resolves new tool-capable models without a deployment opt-in', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        lobehub: {
          enabled: true,
          serverModelLists: [
            {
              abilities: { functionCall: true },
              enabled: true,
              id: 'deployment-new-model',
              type: 'chat',
            },
            { abilities: { functionCall: true }, enabled: true, id: 'kimi-k3', type: 'chat' },
          ],
        },
      },
    });
    expect(
      (await getServerDefaultHeterogeneousModels())['kimi-code'].map(({ model }) => model),
    ).toEqual(['deployment-new-model', 'kimi-k3']);
    await expect(
      resolveServerDefaultHeterogeneousModel('kimi-code', 'deployment-new-model'),
    ).resolves.toMatchObject({ model: 'deployment-new-model' });
  });

  it('offers newly enabled tool-capable catalog aliases to Kimi without an ID allowlist', async () => {
    const ids = ['minimax-m3', 'zai-org/GLM-5.2', 'doubao-seed-2-1-pro', 'qwen3.7-plus'];
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        lobehub: {
          enabled: true,
          serverModelLists: ids.map((id) => ({
            abilities: { functionCall: true },
            enabled: true,
            id,
            type: 'chat',
          })),
        },
      },
    });
    const models = await getServerDefaultHeterogeneousModels();
    expect(models['kimi-code'].map(({ model }) => model)).toEqual(ids);
    await expect(
      resolveServerDefaultHeterogeneousModel('kimi-code', ids[0]),
    ).resolves.toMatchObject({ model: ids[0] });
  });

  it('returns enabled chat models only from the LobeHub relay provider', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        anthropic: {
          enabled: true,
          serverModelLists: [{ enabled: true, id: 'claude-opus-4-8', type: 'chat' }],
        },
        google: {
          enabled: true,
          serverModelLists: [{ enabled: true, id: 'gemini-server', type: 'chat' }],
        },
        lobehub: {
          enabled: true,
          serverModelLists: [
            { enabled: true, id: 'claude-sonnet-4-6', type: 'chat' },
            { enabled: false, id: 'claude-haiku-4-5', type: 'chat' },
            { enabled: true, id: 'gpt-5.4', type: 'chat' },
            { enabled: true, id: 'gpt-4o', type: 'chat' },
            { enabled: true, id: 'gemini-3.1-pro-preview', type: 'chat' },
            { enabled: true, id: 'claude-image', type: 'image' },
          ],
        },
        openai: {
          enabled: true,
          serverModelLists: [{ enabled: true, id: 'gpt-5.4', type: 'chat' }],
        },
      },
    });

    const models = await getServerDefaultHeterogeneousModels();
    for (const agentType of SERVER_DEFAULT_HETEROGENEOUS_AGENT_TYPES) {
      expect(models[agentType]).toEqual([
        { model: 'claude-sonnet-4-6' },
        { model: 'gpt-5.4' },
        { model: 'gpt-4o' },
        { model: 'gemini-3.1-pro-preview' },
      ]);
    }
  });

  it('offers every enabled chat relay model to every agent, Codex included', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        lobehub: {
          enabled: true,
          serverModelLists: [
            { abilities: { functionCall: true }, enabled: true, id: 'kimi-k2.6', type: 'chat' },
            {
              abilities: { functionCall: true },
              enabled: true,
              id: 'deepseek-v4-flash',
              type: 'chat',
            },
            {
              abilities: { functionCall: true },
              enabled: true,
              id: 'deepseek-v4-pro',
              type: 'chat',
            },
            {
              abilities: { functionCall: true },
              enabled: true,
              id: 'glm-5.2',
              type: 'chat',
            },
            {
              abilities: { functionCall: true },
              enabled: true,
              id: 'gemini-3.1-pro-preview',
              type: 'chat',
            },
            { abilities: { reasoning: true }, enabled: true, id: 'no-tools-model', type: 'chat' },
            { abilities: { functionCall: true }, enabled: false, id: 'kimi-k3', type: 'chat' },
            { abilities: { functionCall: true }, enabled: true, id: 'kimi-image', type: 'image' },
          ],
        },
      },
    });

    const models = await getServerDefaultHeterogeneousModels();
    for (const agentType of SERVER_DEFAULT_HETEROGENEOUS_AGENT_TYPES) {
      expect(models[agentType]).toEqual([
        { model: 'kimi-k2.6' },
        { model: 'deepseek-v4-flash' },
        { model: 'deepseek-v4-pro' },
        { model: 'glm-5.2' },
        { model: 'gemini-3.1-pro-preview' },
        { model: 'no-tools-model' },
      ]);
    }
  });

  it('offers tool-capable GPT and Gemini models to Kimi without a profile allowlist', async () => {
    const toolCapableModels = [
      'gpt-5.6-sol',
      'gpt-5.6-terra',
      'gpt-5.6-luna',
      'gpt-5.5',
      'gpt-5.5-pro',
      'gemini-3.7-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-pro-preview',
    ];
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        lobehub: {
          enabled: true,
          serverModelLists: toolCapableModels.map((id) => ({
            abilities: { functionCall: true },
            enabled: true,
            id,
            type: 'chat',
          })),
        },
      },
    });

    const models = await getServerDefaultHeterogeneousModels();

    expect(models['kimi-code']).toEqual(toolCapableModels.map((model) => ({ model })));
    expect(models['claude-code']).toEqual(toolCapableModels.map((model) => ({ model })));
  });

  it('excludes explicit tool incompatibility regardless of legacy deployment profile metadata', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        lobehub: {
          enabled: true,
          serverModelLists: [
            {
              abilities: { functionCall: true },
              agentCompatibility: {
                serverDefaultHeterogeneousProfiles: ['kimi-code/anthropic-v1'],
              },
              enabled: true,
              id: 'private-kimi-model',
              type: 'chat',
            },
            {
              abilities: { functionCall: true },
              agentCompatibility: { serverDefaultHeterogeneousProfiles: [] },
              enabled: true,
              id: 'kimi-k3',
              type: 'chat',
            },
            {
              abilities: { functionCall: false },
              agentCompatibility: {
                serverDefaultHeterogeneousProfiles: ['kimi-code/anthropic-v1'],
              },
              enabled: true,
              id: 'no-tools-model',
              type: 'chat',
            },
          ],
        },
      },
    });

    await expect(getServerDefaultHeterogeneousModels()).resolves.toMatchObject({
      'kimi-code': [{ model: 'private-kimi-model' }, { model: 'kimi-k3' }],
    });
  });

  it('does not advertise hidden runtime-only models', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        lobehub: {
          enabled: true,
          serverModelLists: [
            { abilities: { functionCall: true }, enabled: true, id: 'kimi-k3', type: 'chat' },
            {
              abilities: { functionCall: true },
              enabled: true,
              id: 'lobehub-onboarding-v1',
              type: 'chat',
              visible: false,
            },
          ],
        },
      },
    });

    const models = await getServerDefaultHeterogeneousModels();
    for (const agentType of SERVER_DEFAULT_HETEROGENEOUS_AGENT_TYPES) {
      expect(models[agentType]).toEqual([{ model: 'kimi-k3' }]);
    }
  });

  it('accepts arbitrary chat model ids when the relay catalog declares no abilities', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        lobehub: {
          enabled: true,
          serverModelLists: [
            { enabled: true, id: 'claude-sonnet-4-6', type: 'chat' },
            { enabled: true, id: 'kimi-k2.6', type: 'chat' },
            { enabled: true, id: 'custom-claude-alias', type: 'chat' },
            { enabled: true, id: 'o3-pro', type: 'chat' },
          ],
        },
      },
    });

    const models = await getServerDefaultHeterogeneousModels();
    for (const agentType of SERVER_DEFAULT_HETEROGENEOUS_AGENT_TYPES) {
      expect(models[agentType]).toEqual([
        { model: 'claude-sonnet-4-6' },
        { model: 'kimi-k2.6' },
        { model: 'custom-claude-alias' },
        { model: 'o3-pro' },
      ]);
    }
  });
});

describe('describeServerDefaultHeterogeneousModel', () => {
  it('describes a compatible model from its card and marks native Responses models', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        lobehub: {
          enabled: true,
          serverModelLists: [
            {
              abilities: { functionCall: true, reasoning: true, vision: true },
              contextWindowTokens: 262_144,
              displayName: 'Kimi K3',
              enabled: true,
              id: 'kimi-k3',
              maxOutput: 32_768,
              type: 'chat',
            },
            { enabled: true, id: 'gpt-6-sol', type: 'chat' },
            { abilities: { reasoning: true }, enabled: true, id: 'no-tools-model', type: 'chat' },
          ],
        },
      },
    });

    await expect(describeServerDefaultHeterogeneousModel('codex', 'kimi-k3')).resolves.toEqual({
      abilities: { reasoning: true, vision: true },
      contextWindowTokens: 262_144,
      displayName: 'Kimi K3',
      maxOutput: 32_768,
      model: 'kimi-k3',
      nativeResponses: false,
    });
    await expect(describeServerDefaultHeterogeneousModel('codex', 'gpt-6-sol')).resolves.toEqual({
      abilities: { reasoning: false, vision: false },
      model: 'gpt-6-sol',
      nativeResponses: true,
    });
    await expect(
      describeServerDefaultHeterogeneousModel('codex', 'no-tools-model'),
    ).resolves.toEqual({
      abilities: { reasoning: true, vision: false },
      model: 'no-tools-model',
      nativeResponses: false,
    });
  });
});

describe('resolveServerDefaultHeterogeneousModel', () => {
  it.each([
    { abilities: { functionCall: true }, id: 'new-tool-model', supported: true },
    { id: 'kimi-k3', supported: true },
    { id: 'custom-claude-alias', supported: true },
    { id: 'o3-pro', supported: true },
    { abilities: { functionCall: false }, id: 'deepseek-v4-pro', supported: false },
    { abilities: { functionCall: false }, id: 'claude-sonnet-4-6', supported: false },
    { abilities: { functionCall: false }, id: 'o3-pro', supported: false },
    { abilities: { functionCall: true }, enabled: false, id: 'disabled-model', supported: false },
    { abilities: { functionCall: true }, id: 'hidden-model', supported: false, visible: false },
    { abilities: { functionCall: true }, id: 'image-model', supported: false, type: 'image' },
  ])(
    'uses the same chat model policy for discovery, resolution and description: $id',
    async ({ supported, ...model }) => {
      getServerGlobalConfig.mockResolvedValue({
        aiProvider: {
          lobehub: {
            enabled: true,
            serverModelLists: [{ enabled: true, type: 'chat', ...model }],
          },
        },
      });

      const models = await getServerDefaultHeterogeneousModels();
      for (const agentType of SERVER_DEFAULT_HETEROGENEOUS_AGENT_TYPES) {
        expect(models[agentType]).toEqual(supported ? [{ model: model.id }] : []);

        if (supported) {
          await expect(
            resolveServerDefaultHeterogeneousModel(agentType, model.id),
          ).resolves.toMatchObject({
            model: model.id,
            provider: 'lobehub',
          });
          await expect(
            describeServerDefaultHeterogeneousModel(agentType, model.id),
          ).resolves.toMatchObject({
            model: model.id,
          });
        } else {
          await expect(resolveServerDefaultHeterogeneousModel(agentType, model.id)).rejects.toThrow(
            /not available|not compatible/,
          );
          await expect(
            describeServerDefaultHeterogeneousModel(agentType, model.id),
          ).rejects.toThrow(/not available|not compatible/);
        }
      }
    },
  );

  it('accepts chat models from the LobeHub relay provider regardless of ingress protocol', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        anthropic: {
          enabled: true,
          serverModelLists: [{ enabled: true, id: 'claude-sonnet-4-6', type: 'chat' }],
        },
        lobehub: {
          enabled: true,
          serverModelLists: [
            { enabled: true, id: 'claude-sonnet-4-6', type: 'chat' },
            { enabled: true, id: 'gpt-5.4', type: 'chat' },
            { enabled: true, id: 'gpt-4o', type: 'chat' },
          ],
        },
        openai: {
          enabled: true,
          serverModelLists: [{ enabled: true, id: 'gpt-5.4', type: 'chat' }],
        },
      },
    });

    await expect(
      resolveServerDefaultHeterogeneousModel('claude-code', 'claude-sonnet-4-6'),
    ).resolves.toMatchObject({ model: 'claude-sonnet-4-6', provider: 'lobehub' });
    await expect(resolveServerDefaultHeterogeneousModel('codex', 'gpt-5.4')).resolves.toMatchObject(
      { model: 'gpt-5.4', provider: 'lobehub' },
    );
    await expect(
      resolveServerDefaultHeterogeneousModel('codex', 'claude-sonnet-4-6'),
    ).resolves.toMatchObject({ model: 'claude-sonnet-4-6', provider: 'lobehub' });

    await expect(
      resolveServerDefaultHeterogeneousModel('claude-code', 'gpt-5.4'),
    ).resolves.toMatchObject({ model: 'gpt-5.4', provider: 'lobehub' });
    await expect(
      resolveServerDefaultHeterogeneousModel('kimi-code', 'gpt-5.4'),
    ).resolves.toMatchObject({ model: 'gpt-5.4', provider: 'lobehub' });
    await expect(resolveServerDefaultHeterogeneousModel('codex', 'gpt-4o')).resolves.toMatchObject({
      model: 'gpt-4o',
      provider: 'lobehub',
    });
  });

  it('accepts a tool-capable third-party relay model for Kimi without attestation', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        lobehub: {
          enabled: true,
          serverModelLists: [
            {
              abilities: { functionCall: true },
              enabled: true,
              id: 'kimi-k2.6',
              maxOutput: 65_536,
              type: 'chat',
            },
            { abilities: { reasoning: true }, enabled: true, id: 'no-tools-model', type: 'chat' },
          ],
        },
      },
    });

    await expect(
      resolveServerDefaultHeterogeneousModel('claude-code', 'kimi-k2.6'),
    ).resolves.toEqual({
      maxOutput: 65_536,
      model: 'kimi-k2.6',
      provider: 'lobehub',
      supportsAdaptiveThinking: false,
    });
    await expect(
      resolveServerDefaultHeterogeneousModel('kimi-code', 'kimi-k2.6'),
    ).resolves.toMatchObject({ maxOutput: 65_536, model: 'kimi-k2.6', provider: 'lobehub' });
    await expect(resolveServerDefaultHeterogeneousModel('pi', 'kimi-k2.6')).resolves.toMatchObject({
      model: 'kimi-k2.6',
      provider: 'lobehub',
    });
    await expect(
      resolveServerDefaultHeterogeneousModel('grok-build', 'kimi-k2.6'),
    ).resolves.toMatchObject({ model: 'kimi-k2.6', provider: 'lobehub' });
    await expect(
      resolveServerDefaultHeterogeneousModel('trae', 'kimi-k2.6'),
    ).resolves.toMatchObject({ model: 'kimi-k2.6', provider: 'lobehub' });

    await expect(
      resolveServerDefaultHeterogeneousModel('codex', 'kimi-k2.6'),
    ).resolves.toMatchObject({ model: 'kimi-k2.6', provider: 'lobehub' });
    await expect(
      resolveServerDefaultHeterogeneousModel('codex', 'no-tools-model'),
    ).resolves.toMatchObject({ model: 'no-tools-model', provider: 'lobehub' });
    await expect(
      resolveServerDefaultHeterogeneousModel('claude-code', 'no-tools-model'),
    ).resolves.toMatchObject({ model: 'no-tools-model', provider: 'lobehub' });
  });

  it('keeps hidden runtime aliases resolvable but rejects them for heterogeneous agents', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        lobehub: {
          enabled: true,
          serverModelLists: [
            {
              abilities: { functionCall: true },
              enabled: true,
              id: 'lobehub-onboarding-v1',
              type: 'chat',
              visible: false,
            },
          ],
        },
      },
    });

    await expect(resolveServerModel('lobehub', 'lobehub-onboarding-v1')).resolves.toEqual({
      model: 'lobehub-onboarding-v1',
      provider: 'lobehub',
    });
    await expect(
      resolveServerDefaultHeterogeneousModel('claude-code', 'lobehub-onboarding-v1'),
    ).rejects.toThrow('not compatible with this heterogeneous agent');
  });

  it('preserves the deployment model mapping for a relay selection', async () => {
    getServerGlobalConfig.mockResolvedValue({
      aiProvider: {
        lobehub: {
          enabled: true,
          serverModelLists: [
            {
              abilities: { functionCall: true },
              config: { deploymentName: 'kimi-prod' },
              enabled: true,
              id: 'kimi-k2.6',
              type: 'chat',
            },
          ],
        },
      },
    });

    await expect(
      resolveServerDefaultHeterogeneousModel('claude-code', 'kimi-k2.6'),
    ).resolves.toEqual({
      deploymentName: 'kimi-prod',
      model: 'kimi-k2.6',
      provider: 'lobehub',
      supportsAdaptiveThinking: false,
    });
  });
});
