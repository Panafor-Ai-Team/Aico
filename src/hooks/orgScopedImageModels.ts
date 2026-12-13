import { isDefaultAutoImageModelId } from '@lobechat/business-const';
import type { AiModelForSelect, AiProviderModelListItem } from 'model-bank';

/**
 * Catalog rows for image or video generation, narrowed to what an org member may use.
 *
 * The pinned image generator remains available for image requests even
 * when it is absent from the team's list of enabled models.
 */
export const filterOrgScopedImageModels = (
  catalog: AiProviderModelListItem[],
  allowedModelIds: string[],
  type: 'image' | 'video' = 'image',
): AiModelForSelect[] => {
  const allowSet = new Set(allowedModelIds);

  return catalog
    .filter(
      (model) =>
        model.type === type &&
        // A model the platform admin disabled is hidden even when team-granted.
        model.enabled !== false &&
        (allowSet.has(model.id) || (type === 'image' && isDefaultAutoImageModelId(model.id))),
    )
    .map((model) => ({
      abilities: (model.abilities || {}) as AiModelForSelect['abilities'],
      contextWindowTokens: model.contextWindowTokens,
      description: model.description,
      displayName: model.displayName,
      family: model.family,
      generation: model.generation,
      id: model.id,
      knowledgeCutoff: model.knowledgeCutoff,
      parameters: model.parameters,
      pricing: model.pricing,
      releasedAt: model.releasedAt,
    }));
};
