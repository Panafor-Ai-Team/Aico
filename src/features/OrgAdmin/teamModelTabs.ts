import {
  type CreditUnit,
  DEFAULT_PROVIDER,
  groupModelsByCompany,
  isCvcModelId,
  isManagedAutoModelId,
  MANAGED_EMBEDDING_MODEL,
} from '@lobechat/business-const';
import type { Pricing, PricingUnit, PricingUnitName } from 'model-bank';

import {
  formatPiAmount,
  formatProviderCostUsd,
  formatTokenCoefficient,
  isolateLtr,
  rawUsdToPiTokens,
} from '@/features/AicoBilling/piToken';

export type TeamCatalogModel = {
  approximatePricePerImage?: number | null;
  approximatePricePerVideo?: number | null;
  company?: string;
  displayName?: string | null;
  id: string;
  pricing?: Pricing | null;
  type?: string | null;
};

const TYPE_ORDER = ['chat', 'image', 'video'];

/** The bulk grant must contain only IDs accepted by the team router. */
export const getTeamCatalog = async (
  list: (provider: string) => Promise<(TeamCatalogModel & { enabled?: boolean })[]>,
): Promise<TeamCatalogModel[]> =>
  (await list(DEFAULT_PROVIDER))
    .filter(
      (model) =>
        model.enabled !== false &&
        (model.type === 'embedding'
          ? model.id === MANAGED_EMBEDDING_MODEL
          : TYPE_ORDER.includes(model.type || 'chat') && isCvcModelId(model.id)),
    )
    .map((model) => ({
      approximatePricePerImage: model.pricing?.approximatePricePerImage,
      approximatePricePerVideo: model.pricing?.approximatePricePerVideo,
      company: model.company,
      displayName: model.displayName,
      id: model.id,
      pricing: model.pricing,
      type: model.type,
    }));

const rank = (type: string) => TYPE_ORDER.indexOf(type) + 1 || TYPE_ORDER.length + 1;

const teamModelType = (model: TeamCatalogModel) => model.type || 'chat';

// Embedding models are platform infrastructure and have no team switch.
export const isAlwaysOnTeamModel = (model: Pick<TeamCatalogModel, 'id' | 'type'>) =>
  model.type === 'embedding';

/**
 * One tab per model type in the catalog, chat → image → video first, then any
 * other type. An `all` tab leads when the catalog spans several types so the
 * admin can search across everything. Built from the whole catalog (not the
 * search result) so tabs don't vanish while the admin is typing.
 *
 * Enabled models lead within each developer group, preserving catalog order for ties.
 *
 * Embedding infra rides the `all` tab only: it gets no type tab of its own,
 * keeping tab totals identical to the provider catalog.
 */
export const buildTeamModelTabs = (
  catalog: TeamCatalogModel[],
  isEnabled?: (modelId: string) => boolean,
) => {
  const models = catalog.filter((model) =>
    model.type === 'embedding'
      ? model.id === MANAGED_EMBEDDING_MODEL
      : !isManagedAutoModelId(model.id),
  );
  const byType = new Map<string, TeamCatalogModel[]>();
  const infra: TeamCatalogModel[] = [];
  for (const model of models) {
    if (model.type === 'embedding') {
      infra.push(model);
      continue;
    }
    const type = teamModelType(model);
    byType.set(type, [...(byType.get(type) ?? []), model]);
  }
  const ordered: Array<{ items: TeamCatalogModel[]; type: string }> = [];
  if (byType.size > 1 || infra.length > 0) ordered.push({ items: [...models], type: 'all' });
  for (const [type, items] of [...byType.entries()].sort(([a], [b]) => rank(a) - rank(b))) {
    ordered.push({ items, type });
  }
  for (const tab of ordered) {
    tab.items = groupModelsByCompany(
      tab.items,
      (model) => model.company,
      isEnabled && ((model) => !isEnabled(model.id)),
    );
  }
  return ordered;
};

const positiveRate = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;

/**
 * Every grantable model id across all tabs, de-duplicated (the `all` tab
 * repeats the per-type tabs) in first-seen order. Embeddings have no team grants.
 */
export const collectEnableAllModelIds = (tabs: Array<{ items: TeamCatalogModel[] }>): string[] => [
  ...new Set(
    tabs
      .flatMap((tab) => tab.items)
      .filter((model) => !isAlwaysOnTeamModel(model) && !isManagedAutoModelId(model.id))
      .map((model) => model.id),
  ),
];

/** First rate of a pricing unit (fixed → rate, tiered → first tier, lookup → first price). */
const unitRate = (
  pricing: Pricing | null | undefined,
  name: PricingUnitName,
): number | undefined => {
  const unit: PricingUnit | undefined = pricing?.units?.find((item) => item.name === name);
  if (!unit) return undefined;
  if (unit.strategy === 'fixed') return positiveRate(unit.rate);
  if (unit.strategy === 'tiered') return positiveRate(unit.tiers?.[0]?.rate);
  if (unit.strategy === 'lookup') {
    const first = Object.values(unit.lookup?.prices ?? {})[0];
    return positiveRate(first);
  }
  return undefined;
};

export type TeamModelCost =
  | { input: string; kind: 'chat-split'; output: string }
  | { coefficient: string; kind: 'chat-single' }
  | { kind: 'per-image' | 'per-video'; piAmount: string }
  | { kind: 'per-image' | 'per-video'; usdAmount: string };

const mediaCost = (
  kind: 'per-image' | 'per-video',
  rate: number,
  unit: CreditUnit,
): TeamModelCost =>
  unit === 'usd'
    ? { kind, usdAmount: formatProviderCostUsd(rate) }
    : { kind, piAmount: formatPiAmount(rawUsdToPiTokens(rate)) };

/**
 * Plain-text chat coefficient label (`×4`, `↑×1 ↓×4`) for surfaces that render
 * strings instead of JSX (e.g. the provider model list). Null for per-asset
 * costs and anything else without a chat coefficient.
 */
export const formatCoefficientLabel = (cost: TeamModelCost): string | null => {
  if (cost.kind === 'chat-single') return isolateLtr(cost.coefficient);
  if (cost.kind === 'chat-split') return isolateLtr(`↑${cost.input} ↓${cost.output}`);
  return null;
};

/**
 * What the org admin pays when a team uses this model, in the same convention
 * as the site's model picker: chat shows the CVC usage coefficient (×),
 * image/video shows the viewer's amount per item. Null when the catalog has no usable
 * price for the model.
 */
export const getTeamModelCost = (
  model: TeamCatalogModel,
  locale?: string,
  unit: CreditUnit = 'pi',
): TeamModelCost | null => {
  const type = teamModelType(model);
  // Embedding infra has per-token input pricing but no per-team cost meaning —
  // showing a chat coefficient for it would be wrong.
  if (type === 'embedding') return null;
  if (type === 'image') {
    const rate =
      positiveRate(model.approximatePricePerImage) ??
      positiveRate(model.pricing?.approximatePricePerImage) ??
      unitRate(model.pricing, 'imageGeneration');
    return rate ? mediaCost('per-image', rate, unit) : null;
  }
  if (type === 'video') {
    const rate =
      positiveRate(model.approximatePricePerVideo) ??
      positiveRate(model.pricing?.approximatePricePerVideo) ??
      unitRate(model.pricing, 'videoGeneration');
    return rate ? mediaCost('per-video', rate, unit) : null;
  }
  const input = unitRate(model.pricing, 'textInput');
  if (!input) return null;
  const output = unitRate(model.pricing, 'textOutput');
  if (!output || output === input) {
    return {
      coefficient: formatTokenCoefficient(input, model.pricing?.creditsPerUsd, locale),
      kind: 'chat-single',
    };
  }
  return {
    input: formatTokenCoefficient(input, model.pricing?.creditsPerUsd, locale),
    kind: 'chat-split',
    output: formatTokenCoefficient(output, model.pricing?.creditsPerUsd, locale),
  };
};
