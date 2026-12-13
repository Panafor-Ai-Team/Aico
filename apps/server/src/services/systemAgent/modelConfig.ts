import {
  DEFAULT_EMBEDDING_PROVIDER,
  DEFAULT_PROVIDER,
  isManagedProviderId,
  MANAGED_EMBEDDING_MODEL,
  toLiveManagedModelId,
} from '@lobechat/business-const';
import { DEFAULT_SYSTEM_AGENT_CONFIG } from '@lobechat/const';
import type { SystemAgentItem, UserServiceModelConfigKey } from '@lobechat/types';

interface ResolveSystemAgentModelConfigParams {
  override?: Partial<Pick<SystemAgentItem, 'model' | 'provider'>>;
  taskConfig?: Partial<SystemAgentItem>;
  taskKey: UserServiceModelConfigKey;
}

export const resolveSystemAgentModelConfig = async ({
  override,
  taskConfig,
  taskKey,
}: ResolveSystemAgentModelConfigParams): Promise<{ model: string; provider: string }> => {
  const defaults = DEFAULT_SYSTEM_AGENT_CONFIG[taskKey];
  const model = override?.model || taskConfig?.model || defaults.model;
  const provider = override?.provider || taskConfig?.provider || defaults.provider;

  if (!isManagedProviderId(provider)) return { model, provider };
  if (taskKey === 'userMemoryEmbedding' || taskKey === 'fileEmbedding') {
    return { model: MANAGED_EMBEDDING_MODEL, provider: DEFAULT_EMBEDDING_PROVIDER };
  }
  return { model: toLiveManagedModelId(model), provider: DEFAULT_PROVIDER };
};
