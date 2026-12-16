import { isCvcModelId } from '@lobechat/business-const';
import { isPanaken, PANAKEN_CREDITS_PER_USD } from '@lobechat/const/panaken';
import type { ChatModelCard } from '@lobechat/types';
import type { ModelAbilities } from 'model-bank';

import {
  type OpenRouterCatalogSyncRun,
  type OpenRouterCatalogSyncStatus,
  OpenRouterModelCatalogModel,
} from '@/database/models/openrouterModelCatalog';
import type { LobeChatDatabase } from '@/database/type';
import { getManagedProviderClient } from '@/server/services/managedProvider';
import { tokensPerUsd } from '@/server/services/managedProvider/cheapvibecode';

const toAbilities = (model: ChatModelCard): ModelAbilities => {
  const abilities: ModelAbilities = {};
  if (model.files) abilities.files = true;
  if (typeof model.functionCall === 'boolean') abilities.functionCall = model.functionCall;
  if (model.imageOutput) abilities.imageOutput = true;
  if (typeof model.reasoning === 'boolean') abilities.reasoning = model.reasoning;
  if (model.search) abilities.search = true;
  if (model.video) abilities.video = true;
  if (typeof model.vision === 'boolean') abilities.vision = model.vision;
  return abilities;
};

// CVC lists the chat models. Gemini embeddings and media have local cards.
const fetchManagedCatalog = async (): Promise<ChatModelCard[]> => {
  const client = getManagedProviderClient();
  if (!client.listModels) {
    throw new Error(`Managed provider ${client.providerId} cannot list models`);
  }
  return client.listModels();
};

const isUpstreamChat = (model: { id: string; type?: string | null }) =>
  (model.type ?? 'chat') === 'chat' && isCvcModelId(model.id);

/**
 * Why a fetched catalog should not replace the stored one, or null when it may.
 *
 * `replaceCatalog` deletes every row missing from the response, and the usage
 * ledger cannot price a model without catalog pricing. A truncated or
 * price-less response from a flaky upstream would therefore leave models
 * unpriced until the next sync — so it is refused and the previous catalog,
 * with its last known coefficients, keeps serving.
 */
export const catalogFetchRejection = ({
  existingChatCount,
  fetched,
  requirePricing,
}: {
  existingChatCount: number;
  fetched: ChatModelCard[];
  requirePricing: boolean;
}): string | null => {
  const chat = fetched.filter(isUpstreamChat);

  if (chat.length === 0) {
    return 'Refused catalog without concrete chat models; keeping the previous catalog';
  }
  if (existingChatCount >= 4 && chat.length * 2 < existingChatCount) {
    return `Refused catalog with ${chat.length} chat models (had ${existingChatCount}); keeping the previous catalog`;
  }
  if (requirePricing && !chat.some((model) => model.pricing)) {
    return 'Refused catalog with no priced chat models; keeping the previous catalog';
  }
  if (requirePricing && isPanaken()) {
    if (
      chat.some(
        (model) =>
          !model.company?.trim() || model.pricing?.creditsPerUsd !== PANAKEN_CREDITS_PER_USD,
      )
    ) {
      return 'Refused incomplete Panaken metadata, keeping the previous catalog';
    }
    const unpriced = chat.some((model) =>
      ['textInput', 'textOutput'].some((name) => {
        const unit = model.pricing?.units?.find((item) => item.name === name);
        return (
          unit?.strategy !== 'fixed' ||
          unit.unit !== 'millionTokens' ||
          !Number.isFinite(unit.rate) ||
          unit.rate <= 0
        );
      }),
    );
    if (unpriced) return 'Refused incomplete Panaken pricing, keeping the previous catalog';
  }
  return null;
};

export class OpenRouterModelCatalogSyncService {
  private catalog: OpenRouterModelCatalogModel;

  constructor(db: LobeChatDatabase) {
    this.catalog = new OpenRouterModelCatalogModel(db);
  }

  getStatus = async (): Promise<OpenRouterCatalogSyncStatus> => {
    return this.catalog.getSyncStatus();
  };

  listHistory = async (limit = 20): Promise<OpenRouterCatalogSyncRun[]> => {
    return this.catalog.listSyncRuns(limit);
  };

  /** Per-model published coefficients for the admin model table. */
  listCatalogCoefficients = async () => {
    // Preserve the admin fallback for pre-upgrade rows. New snapshots carry
    // their own unit so a future gateway change cannot reinterpret them.
    return this.catalog.listCoefficients({ tokensPerUsd: tokensPerUsd() });
  };

  /** Choose which catalog models the site offers. */
  setModelsEnabled = async (ids: string[], enabled: boolean) => {
    return this.catalog.setModelsEnabled(ids, enabled);
  };

  /**
   * If the catalog is empty (first setup), pull OpenRouter once.
   * Returns whether a sync was attempted.
   */
  ensureInitialCatalog = async (): Promise<{
    synced: boolean;
    status: OpenRouterCatalogSyncStatus;
  }> => {
    const count = await this.catalog.count();
    if (count > 0) {
      return { status: await this.catalog.getSyncStatus(), synced: false };
    }
    const status = await this.sync('bootstrap');
    return { status, synced: true };
  };

  /**
   * Fetch the live OpenRouter catalog and persist it for the managed Aico provider.
   * @param triggeredBy `cron` | `bootstrap` | `manual:<userId>`
   */
  sync = async (triggeredBy: string): Promise<OpenRouterCatalogSyncStatus> => {
    try {
      const models = (await fetchManagedCatalog()).filter(isUpstreamChat);

      const existing = await this.catalog.listPricingRows();
      const rejection = catalogFetchRejection({
        existingChatCount: existing.filter(isUpstreamChat).length,
        fetched: models,
        requirePricing: true,
      });
      if (rejection) return this.catalog.markSyncError({ error: rejection, triggeredBy });

      return await this.catalog.replaceCatalog({
        models: models.map((model, index) => ({
          abilities: toAbilities(model),
          ...(isPanaken() && { catalogOrder: index, company: model.company }),
          contextWindowTokens: model.contextWindowTokens,
          description: model.description,
          displayName: model.displayName,
          id: model.id,
          // Kept in the payload: the usage ledger bounds a hold by the model's own output cap.
          maxOutput: model.maxOutput,
          parameters: model.parameters,
          pricing: model.pricing,
          releasedAt: model.releasedAt,
          settings: model.settings,
          type: model.type ?? 'chat',
        })),
        triggeredBy,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.catalog.markSyncError({ error: message, triggeredBy });
    }
  };
}
