import { DEFAULT_PROVIDER, isManagedProviderId } from '@lobechat/business-const';

import { AiInfraRepos } from '@/database/repositories/aiInfra';
import type { LobeChatDatabase } from '@/database/type';
import { getServerGlobalConfig } from '@/server/globalConfig';
import { getUserScopedAiProviderModelList } from '@/server/services/aiProviderAccess';
import type { ProviderConfig } from '@/types/user/settings';

/** Model discovery must not authorize a generation, reserve trial usage or repair keys. */
export async function listManagedModels(
  db: LobeChatDatabase,
  userId: string,
  provider: string,
  workspaceId?: string,
) {
  if (!isManagedProviderId(provider)) throw new Error('Managed provider required');
  const id = provider === 'aico' ? DEFAULT_PROVIDER : provider;
  const { aiProvider } = await getServerGlobalConfig();
  const repo = new AiInfraRepos(
    db,
    userId,
    aiProvider as Record<string, ProviderConfig>,
    workspaceId,
  );
  return getUserScopedAiProviderModelList(userId, id, {}, (options) =>
    repo.getAiProviderModelList(id, options),
  );
}
