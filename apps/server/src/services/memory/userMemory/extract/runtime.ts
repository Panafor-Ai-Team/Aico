import {
  BRANDING_PROVIDER,
  DEFAULT_EMBEDDING_PROVIDER,
  MANAGED_EMBEDDING_MODEL,
  MANAGED_PROVIDER_ID,
} from '@lobechat/business-const';
import { isLobeHubModelAvailable } from '@lobechat/business-model-bank/model-config';
import { resolveBusinessModelMapping } from '@lobechat/business-model-runtime';
import type { BaseExtractorDependencies } from '@lobechat/memory-user-memory';
import type { ModelRuntimeHooks } from '@lobechat/model-runtime';
import { ModelRuntime } from '@lobechat/model-runtime';
import type { AiProviderRuntimeState, UserServiceModelConfig } from '@lobechat/types';
import debug from 'debug';

import { getBusinessModelRuntimeHooks } from '@/business/server/model-runtime';
import { AiInfraRepos } from '@/database/repositories/aiInfra';
import type { MemoryAgentConfig } from '@/server/globalConfig/parseMemoryExtractionConfig';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';
import { createUserEndpointGuardedRuntime } from '@/server/modules/ModelRuntime/userEndpointGuard';
import { isSharedInferenceKey } from '@/server/services/aico/ledger/config';
import {
  initBilledMemoryRuntime,
  isManagedMemoryProvider,
  resolveMemoryBillingContext,
} from '@/server/services/aico/memoryBilling';
import { toServerCallModelId } from '@/server/services/aico/serverModelRuntime';
import { getUserScopedAiProviderRuntimeState } from '@/server/services/aiProviderAccess';
import type { GlobalMemoryLayer } from '@/types/serverConfig';
import type { LayersEnum } from '@/types/userMemory';
import { resolveEmbeddingTokenLimit } from '@/utils/tokenizer/embedding';

import { runMemoryGeneration } from '../generationRateLimit';
import type { MemoryExtractionExecutorContext } from './context';
import type { ResolvedMemoryServiceConfig, RuntimeBundle } from './types';

export type ProviderKeyVaultMap = Record<
  string,
  AiProviderRuntimeState['runtimeConfig'][string]['keyVaults'] | undefined
>;

const normalizeProvider = (provider: string) => provider.toLowerCase();

const extractCredentialsFromVault = (vault?: Record<string, unknown>) => {
  if (!vault || typeof vault !== 'object') return {};

  const apiKey = 'apiKey' in vault && typeof vault.apiKey === 'string' ? vault.apiKey : undefined;
  const baseURL =
    'baseURL' in vault && typeof vault.baseURL === 'string' ? vault.baseURL : undefined;

  return { apiKey, baseURL };
};

export const resolveLayerModels = (
  layers: Partial<Record<GlobalMemoryLayer, string>> | undefined,
  fallback: Record<GlobalMemoryLayer, string>,
  provider?: string,
): Record<LayersEnum, string> => {
  const resolveModel = (layer: GlobalMemoryLayer) =>
    toServerCallModelId(provider?.toLowerCase() || 'openai', layers?.[layer] ?? fallback[layer]);

  return {
    activity: resolveModel('activity'),
    context: resolveModel('context'),
    experience: resolveModel('experience'),
    identity: resolveModel('identity'),
    preference: resolveModel('preference'),
  };
};

const maskSecret = (value?: string) => {
  if (!value) return 'undefined';
  if (value.length <= 8) return `${value[0]}***${value.at(-1)}`;

  return `${value.slice(0, 6)}***${value.slice(-4)}`;
};

export type ProviderCredential = { apiKey?: string; baseURL?: string };

export type RuntimeResolveOptions = {
  fallback?: ProviderCredential;
  preferred?: {
    providerIds?: string[];
  };
  userId?: string;
};

export const resolveRuntimeAgentConfig = (
  agent: MemoryAgentConfig,
  keyVaults?: ProviderKeyVaultMap,
  options?: RuntimeResolveOptions,
  hooks?: ModelRuntimeHooks,
) => {
  const normalizedPreferredProviders = (options?.preferred?.providerIds || [])
    .map(normalizeProvider)
    .filter(Boolean);

  const providerOrder = Array.from(
    new Set([
      ...normalizedPreferredProviders,
      normalizeProvider(agent.provider || 'openai'),
      ...Object.keys(keyVaults || {}),
    ]),
  );

  for (const provider of providerOrder) {
    if (provider === 'lobehub') {
      debugRuntimeInit(agent, {
        provider,
        source: 'user-vault' as const,
      });

      return ModelRuntime.initializeWithProvider(provider, { userId: options?.userId }, hooks);
    }

    const { apiKey: userApiKey, baseURL: userBaseURL } = extractCredentialsFromVault(
      keyVaults?.[provider],
    );
    if (!userApiKey) {
      console.warn(
        `[memory-extraction] skipping provider ${provider} due to missing API key in user vault`,
      );
      continue;
    }

    debugRuntimeInit(agent, {
      apiKey: userApiKey,
      baseURL: userBaseURL,
      provider,
      source: 'user-vault' as const,
    });

    // Only use the user baseURL if we are also using their API key; otherwise fall back entirely
    // to system config to avoid mixing credentials.
    return new ModelRuntime(
      createUserEndpointGuardedRuntime({
        create: () =>
          ModelRuntime.createProviderRuntime(provider, {
            apiKey: userApiKey,
            baseURL: userBaseURL,
            userId: options?.userId,
          }),
        endpoints: [userBaseURL],
        provider,
      }),
    );
  }

  debugRuntimeInit(agent, {
    apiKey: agent.apiKey || options?.fallback?.apiKey,
    baseURL: agent.baseURL || options?.fallback?.baseURL,
    provider: agent.provider || 'openai',
    source: 'system-config' as const,
  });

  return ModelRuntime.initializeWithProvider(agent.provider || 'openai', {
    apiKey: agent.apiKey || options?.fallback?.apiKey,
    baseURL: agent.baseURL || options?.fallback?.baseURL,
    userId: options?.userId,
  });
};

const logRuntime = debug('lobe-server:memory:user-memory:runtime');

const debugRuntimeInit = (
  agent: MemoryAgentConfig,
  resolved: {
    apiKey?: string;
    baseURL?: string;
    provider: string;
    source: 'user-vault' | 'system-config';
  },
) => {
  if (!logRuntime.enabled) return;
  logRuntime('init runtime', {
    agentModel: agent.model,
    agentProvider: agent.provider || 'openai',
    apiKey: maskSecret(resolved.apiKey),
    baseURL: resolved.baseURL,
    provider: resolved.provider,
    source: resolved.source,
  });
};

const MEMORY_MODEL_SETTINGS = [
  ['memoryAnalysisAgentConfig', 'chat'],
  ['userMemoryEmbedding', 'embedding'],
  ['userMemoryPersonaWriter', 'chat'],
] as const;

/**
 * Drops a user's memory model choice when it names a LobeHub model that is no longer served, so
 * extraction falls back to the platform default instead of failing every run with
 * `LobeHubModelDeprecated`. Choices on other providers are the user's to fix and stay as set.
 */
export async function withoutRetiredLobeHubMemoryModels(
  systemAgent: Partial<UserServiceModelConfig> | undefined,
  userEmail?: string | null,
): Promise<Partial<UserServiceModelConfig> | undefined> {
  if (!systemAgent) return systemAgent;
  let result = systemAgent;
  for (const [key, type] of MEMORY_MODEL_SETTINGS) {
    const item = systemAgent[key];
    if (item?.provider !== BRANDING_PROVIDER || !item.model) continue;
    const { resolvedModelId } = await resolveBusinessModelMapping(item.provider, item.model);
    if (await isLobeHubModelAvailable(resolvedModelId, type, { userEmail })) continue;
    const { [key]: _retired, ...rest } = result;
    result = rest;
  }
  return result;
}

export function resolveUserMemoryAgent(
  systemAgent: Partial<UserServiceModelConfig> | undefined,
  key: keyof Pick<
    UserServiceModelConfig,
    'userMemoryEmbedding' | 'memoryAnalysisAgentConfig' | 'userMemoryPersonaWriter'
  >,
  fallback: MemoryAgentConfig,
): MemoryAgentConfig {
  const override = systemAgent?.[key];
  const requested = override?.provider || fallback.provider;
  const managedEmbedding = key === 'userMemoryEmbedding' && isManagedMemoryProvider(requested);
  const provider = managedEmbedding ? DEFAULT_EMBEDDING_PROVIDER : requested;
  const shouldInheritCredentials =
    !override?.provider ||
    normalizeProvider(override.provider) === normalizeProvider(fallback.provider || 'openai');
  const contextLimit =
    typeof override?.contextLimit === 'number' &&
    Number.isFinite(override.contextLimit) &&
    override.contextLimit > 0
      ? Math.floor(override.contextLimit)
      : fallback.contextLimit;

  const model = managedEmbedding ? MANAGED_EMBEDDING_MODEL : override?.model || fallback.model;

  return {
    apiKey: shouldInheritCredentials ? fallback.apiKey : undefined,
    baseURL: shouldInheritCredentials ? fallback.baseURL : undefined,
    contextLimit,
    language: fallback.language,
    model:
      key === 'memoryAnalysisAgentConfig'
        ? toServerCallModelId(provider?.toLowerCase() || 'openai', model)
        : model,
    provider,
  };
}

export function resolveUserMemoryServiceConfig(
  ctx: MemoryExtractionExecutorContext,
  systemAgent?: Partial<UserServiceModelConfig>,
): ResolvedMemoryServiceConfig {
  const gatekeeper = ctx.resolveUserMemoryAgent(
    systemAgent,
    'memoryAnalysisAgentConfig',
    ctx.privateConfig.agentGateKeeper,
  );
  const layerExtractor = ctx.resolveUserMemoryAgent(
    systemAgent,
    'memoryAnalysisAgentConfig',
    ctx.privateConfig.agentLayerExtractor,
  );
  const embedding = ctx.resolveUserMemoryAgent(
    systemAgent,
    'userMemoryEmbedding',
    ctx.privateConfig.embedding,
  );
  const layerModels = systemAgent?.memoryAnalysisAgentConfig?.model
    ? {
        activity: layerExtractor.model,
        context: layerExtractor.model,
        experience: layerExtractor.model,
        identity: layerExtractor.model,
        preference: layerExtractor.model,
      }
    : resolveLayerModels(
        undefined,
        ctx.privateConfig.agentLayerExtractor.layers,
        layerExtractor.provider,
      );

  return {
    agents: {
      embedding,
      gatekeeper,
      layerExtractor,
    },
    embeddingContextLimit:
      resolveEmbeddingTokenLimit(embedding.model, embedding.contextLimit) ??
      layerExtractor.contextLimit,
    extractorContextLimit: layerExtractor.contextLimit,
    modelConfig: {
      embeddingsModel: embedding.model,
      gateModel: gatekeeper.model,
      layerModels,
      observabilityS3: ctx.privateConfig.observabilityS3,
    },
    overrides: {
      embedding: {
        model: Boolean(systemAgent?.userMemoryEmbedding?.model),
        provider: Boolean(systemAgent?.userMemoryEmbedding?.provider),
      },
      gatekeeper: {
        model: Boolean(systemAgent?.memoryAnalysisAgentConfig?.model),
        provider: Boolean(systemAgent?.memoryAnalysisAgentConfig?.provider),
      },
      layerExtractor: {
        model: Boolean(systemAgent?.memoryAnalysisAgentConfig?.model),
        provider: Boolean(systemAgent?.memoryAnalysisAgentConfig?.provider),
      },
    },
  };
}

export async function getAiProviderRuntimeState(
  ctx: MemoryExtractionExecutorContext,
  userId: string,
  workspaceId?: string,
): Promise<AiProviderRuntimeState> {
  const db = await ctx.db;
  const aiInfraRepos = new AiInfraRepos(db, userId, ctx.aiProviderConfig, workspaceId);

  return getUserScopedAiProviderRuntimeState(
    userId,
    () => aiInfraRepos.getAiProviderRuntimeState(KeyVaultsGateKeeper.getUserKeyVaults),
    { throwOnUnresolvedAccess: true },
  );
}

export async function resolveRuntimeKeyVaults(
  ctx: MemoryExtractionExecutorContext,
  runtimeState: AiProviderRuntimeState,
  memoryServiceConfig: ResolvedMemoryServiceConfig,
): Promise<ProviderKeyVaultMap> {
  const normalizedRuntimeConfig = Object.fromEntries(
    Object.entries(runtimeState.runtimeConfig || {}).map(([providerId, config]) => [
      normalizeProvider(providerId),
      config,
    ]),
  );

  const keyVaults: ProviderKeyVaultMap = {};

  const gatekeeperProvider = await AiInfraRepos.tryMatchingProviderFrom(runtimeState, {
    fallbackProvider: memoryServiceConfig.agents.gatekeeper.provider,
    label: 'gatekeeper',
    modelId: memoryServiceConfig.modelConfig.gateModel,
    preferredModels: memoryServiceConfig.overrides.gatekeeper.model
      ? undefined
      : ctx.gatekeeperPreferredModels,
    preferredProviders: memoryServiceConfig.overrides.gatekeeper.provider
      ? undefined
      : ctx.gatekeeperPreferredProviders,
  });
  const gatekeeperRuntime = normalizedRuntimeConfig[gatekeeperProvider];
  if (gatekeeperRuntime?.keyVaults) {
    keyVaults[gatekeeperProvider] = gatekeeperRuntime.keyVaults;
  }

  const embeddingProvider = await AiInfraRepos.tryMatchingProviderFrom(runtimeState, {
    fallbackProvider: memoryServiceConfig.agents.embedding.provider,
    label: 'embedding',
    modelId: memoryServiceConfig.modelConfig.embeddingsModel,
    preferredModels: memoryServiceConfig.overrides.embedding.model
      ? undefined
      : ctx.embeddingPreferredModels,
    preferredProviders: memoryServiceConfig.overrides.embedding.provider
      ? undefined
      : ctx.embeddingPreferredProviders,
  });
  const embeddingRuntime = normalizedRuntimeConfig[embeddingProvider];
  if (embeddingRuntime?.keyVaults) {
    keyVaults[embeddingProvider] = embeddingRuntime.keyVaults;
  }

  for (const model of Object.values(memoryServiceConfig.modelConfig.layerModels)) {
    if (!model) continue;
    const providerId = await AiInfraRepos.tryMatchingProviderFrom(runtimeState, {
      fallbackProvider: memoryServiceConfig.agents.layerExtractor.provider,
      label: 'layer extractor',
      modelId: model,
      preferredModels: memoryServiceConfig.overrides.layerExtractor.model
        ? undefined
        : ctx.layerPreferredModels,
      preferredProviders: memoryServiceConfig.overrides.layerExtractor.provider
        ? undefined
        : ctx.layerPreferredProviders,
    });
    const runtime = normalizedRuntimeConfig[providerId];
    if (runtime?.keyVaults) {
      keyVaults[providerId] = runtime.keyVaults;
    }
  }

  return keyVaults;
}

export async function getRuntime(
  ctx: MemoryExtractionExecutorContext,
  userId: string,
  memoryServiceConfig: ResolvedMemoryServiceConfig,
  keyVaults?: ProviderKeyVaultMap,
  workspaceId?: string,
): Promise<RuntimeBundle> {
  // Managed runtimes capture a wallet and authorization for one operation.
  const { embedding, gatekeeper, layerExtractor } = memoryServiceConfig.agents;
  const cacheable = ![embedding, gatekeeper, layerExtractor].some((agent) =>
    isManagedMemoryProvider(agent.provider),
  );

  const cacheKey = [
    userId,
    workspaceId ?? '',
    memoryServiceConfig.agents.embedding.provider,
    memoryServiceConfig.agents.gatekeeper.provider,
    memoryServiceConfig.agents.layerExtractor.provider,
  ].join(':');
  const cached = cacheable && ctx.runtimeCache.get(cacheKey);
  if (cached) return cached;

  const embeddingOptions: RuntimeResolveOptions = {
    fallback: {
      apiKey: memoryServiceConfig.agents.embedding.apiKey,
      baseURL: memoryServiceConfig.agents.embedding.baseURL,
    },
    preferred: {
      providerIds: memoryServiceConfig.overrides.embedding.provider
        ? undefined
        : ctx.embeddingPreferredProviders,
    },
    userId,
  };

  const gatekeeperOptions: RuntimeResolveOptions = {
    fallback: {
      apiKey: memoryServiceConfig.agents.gatekeeper.apiKey,
      baseURL: memoryServiceConfig.agents.gatekeeper.baseURL,
    },
    preferred: {
      providerIds: memoryServiceConfig.overrides.gatekeeper.provider
        ? undefined
        : ctx.gatekeeperPreferredProviders,
    },
    userId,
  };

  const layerExtractorOptions: RuntimeResolveOptions = {
    fallback: {
      apiKey: memoryServiceConfig.agents.layerExtractor.apiKey,
      baseURL: memoryServiceConfig.agents.layerExtractor.baseURL,
    },
    preferred: {
      providerIds: memoryServiceConfig.overrides.layerExtractor.provider
        ? undefined
        : ctx.layerPreferredProviders,
    },
    userId,
  };

  const hooks = getBusinessModelRuntimeHooks(userId, 'lobehub');
  const { agents, modelConfig } = memoryServiceConfig;

  // Aico: managed providers bill the user's preferred source; BYOK / custom
  // providers keep the upstream resolution (the cost is already the user's).
  const db = await ctx.db;
  let billingContext: Awaited<ReturnType<typeof resolveMemoryBillingContext>> | undefined;
  const buildRuntime = async (
    agent: MemoryAgentConfig,
    options: RuntimeResolveOptions,
    kind: 'embedding' | 'generation',
    modelId: string,
  ) => {
    if (!isManagedMemoryProvider(agent.provider)) {
      return resolveRuntimeAgentConfig(agent, keyVaults, options, hooks);
    }
    billingContext ??= await resolveMemoryBillingContext(db, userId);
    return initBilledMemoryRuntime({
      billingContext,
      db,
      kind,
      modelId,
      provider: agent.provider!,
      userId,
      workspaceId,
    });
  };
  const buildGenerationRuntime = async (
    agent: MemoryAgentConfig,
    options: RuntimeResolveOptions,
    modelId: string,
  ): Promise<BaseExtractorDependencies['modelRuntime']> => {
    const runtime = await buildRuntime(agent, options, 'generation', modelId);
    if (MANAGED_PROVIDER_ID !== 'cheapvibecode' || !isManagedMemoryProvider(agent.provider)) {
      return runtime;
    }

    const scope = isSharedInferenceKey() ? 'shared' : JSON.stringify([userId, billingContext]);
    return {
      generateObject: (payload, generationOptions) =>
        runMemoryGeneration(
          scope,
          () => runtime.generateObject(payload, generationOptions),
          generationOptions?.signal,
        ),
    };
  };

  const runtimes: RuntimeBundle = {
    embeddings: await buildRuntime(
      agents.embedding,
      embeddingOptions,
      'embedding',
      modelConfig.embeddingsModel,
    ),
    gatekeeper: await buildGenerationRuntime(
      agents.gatekeeper,
      gatekeeperOptions,
      modelConfig.gateModel,
    ),
    layerExtractor: await buildGenerationRuntime(
      agents.layerExtractor,
      layerExtractorOptions,
      agents.layerExtractor.model ||
        Object.values(modelConfig.layerModels).find(Boolean) ||
        modelConfig.gateModel,
    ),
  };

  if (cacheable) {
    if (ctx.runtimeCache.size >= 200) ctx.runtimeCache.clear();
    ctx.runtimeCache.set(cacheKey, runtimes);
  }

  return runtimes;
}
