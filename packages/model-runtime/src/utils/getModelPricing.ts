import type {
  LobeDefaultAiModelListItem,
  ModelParamsSchema,
  Pricing,
  TTSModelParamsSchema,
  VideoModelParamsSchema,
} from 'model-bank';
import {
  applyPricingMultiplier,
  CHEAPVIBECODE_GENERATION_CATALOG_CARDS,
  composeMultiplierBp,
} from 'model-bank';

import type { ModelPricingContext } from '../types';

interface BusinessModelConfigModule {
  loadModels: (options?: {
    pricingContext?: ModelPricingContext;
  }) => Promise<LobeDefaultAiModelListItem[]>;
}

/**
 * Find the model card that prices `model`:
 * 1. First try the specified provider
 * 2. If not found, try other providers with the same model name
 *
 * TODO: Add a fallback provider priority list. When no provider is specified,
 * first try official providers, then other providers. Same applies to getFallbackModelProperty
 */
const findModelCard = async (
  model: string,
  provider: string | undefined,
  pricingContext: ModelPricingContext | undefined,
  hasProperty: (card: LobeDefaultAiModelListItem) => boolean,
): Promise<LobeDefaultAiModelListItem | undefined> => {
  const { loadModels } =
    (await import('@lobechat/business-model-bank/model-config')) as BusinessModelConfigModule;
  const models = await loadModels(pricingContext ? { pricingContext } : undefined);

  if (provider) {
    const exactMatch = models.find((m) => m.id === model && m.providerId === provider);
    if (exactMatch && hasProperty(exactMatch)) return exactMatch;
  }

  if (provider === 'cheapvibecode') return;
  const fallbackMatch = models.find((m) => m.id === model);
  return fallbackMatch && hasProperty(fallbackMatch) ? fallbackMatch : undefined;
};

export async function getModelPricing(
  model: string,
  provider?: string,
  pricingContext?: ModelPricingContext,
): Promise<Pricing | undefined> {
  // ChatGPT subscriptions have no per-token price, including for IDs shared with OpenAI.
  if (provider === 'chatgpt') return undefined;

  // Managed Aico traffic resells upstream capacity: the caller passes the
  // platform multiplier so every cost derived from this pricing is the billed
  // amount. Raw rates stay server-side.
  //
  // A per-model correction (AICO-187) is composed on top, because some upstream
  // models bill above their published coefficient and the picker applies the
  // same pair — reporting a cost without it would contradict the listed price.
  const modelBp = pricingContext?.modelCostMultiplierBp?.[model];
  const withMultiplier = (pricing: Pricing): Pricing => {
    if (!pricingContext?.costMultiplierBp && !modelBp) return pricing;
    return applyPricingMultiplier(
      pricing,
      composeMultiplierBp(pricingContext?.costMultiplierBp, modelBp),
    );
  };

  // Server-resolved managed-catalog pricing wins: the static bank never lists
  // dynamic catalog ids, and without this every such model streams with no
  // usage.cost.
  const resolved = pricingContext?.resolvedPricing;
  if (resolved && resolved.modelId === model && resolved.pricing) {
    return withMultiplier(resolved.pricing);
  }

  if (provider === 'cheapvibecode') {
    const generation = CHEAPVIBECODE_GENERATION_CATALOG_CARDS.find((m) => m.id === model);
    if (generation) return generation.pricing && withMultiplier(generation.pricing);
  }
  const card = await findModelCard(model, provider, pricingContext, (m) => !!m.pricing);
  return card?.pricing ? withMultiplier(card.pricing) : undefined;
}

/**
 * Parameter schema of a generation model card, resolved like {@link getModelPricing} so the
 * defaults used for a request come from the same card that prices it.
 */
export async function getModelParameters(
  model: string,
  provider?: string,
  pricingContext?: ModelPricingContext,
): Promise<ModelParamsSchema | TTSModelParamsSchema | VideoModelParamsSchema | undefined> {
  if (provider === 'cheapvibecode') {
    const generation = CHEAPVIBECODE_GENERATION_CATALOG_CARDS.find((m) => m.id === model);
    if (generation) return generation.parameters;
  }
  const card = await findModelCard(
    model,
    provider,
    pricingContext,
    (m) => 'parameters' in m && !!m.parameters,
  );
  return card && 'parameters' in card ? card.parameters : undefined;
}

/**
 * Model type (`chat`, `decision`, …) of the model-bank card for `model`, resolved like
 * {@link getModelPricing}. Undefined when model-bank does not list the model.
 */
export async function getModelType(
  model: string,
  provider?: string,
  pricingContext?: ModelPricingContext,
): Promise<LobeDefaultAiModelListItem['type'] | undefined> {
  const card = await findModelCard(model, provider, pricingContext, (m) => !!m.type);
  return card?.type;
}
