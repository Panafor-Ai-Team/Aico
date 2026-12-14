import { DEFAULT_USER_MEMORY_EMBEDDING_MODEL_ITEM } from '@lobechat/const';
import { type LobeChatDatabase } from '@lobechat/database';

import { AicoBillingModel } from '@/database/models/aicoBilling';
import { FtsSearchCandidateError } from '@/database/repositories/ftsSearch';
import { getServerDefaultFilesConfig } from '@/server/globalConfig';
import { initEmbeddingRuntimeFromDB } from '@/server/modules/ModelRuntime';
import { resolvePreferredGenerationBilling } from '@/server/services/aico/generationBilling';

export const getEmbeddingRuntime = async (serverDB: LobeChatDatabase, userId: string) => {
  const { provider, model: embeddingModel } =
    getServerDefaultFilesConfig().embeddingModel || DEFAULT_USER_MEMORY_EMBEDDING_MODEL_ITEM;
  const billingModel = new AicoBillingModel(serverDB);
  const billingContext = await resolvePreferredGenerationBilling(
    async (id) => (await billingModel.getUserWallet(id)) ?? null,
    userId,
  );
  const agentRuntime = await initEmbeddingRuntimeFromDB(serverDB, userId, provider, undefined, {
    billingContext,
    modelId: embeddingModel,
  });

  return { agentRuntime, embeddingModel };
};

/** Candidate-provider outages must not be converted into successful empty memory responses. */
export const rethrowCandidateSearchError = (error: unknown) => {
  if (error instanceof FtsSearchCandidateError) throw error;
};
