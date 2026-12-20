import {
  BRANDING_PROVIDER,
  DEFAULT_MANAGED_PROVIDER_ID,
  MANAGED_PROVIDER_IDS,
  type ManagedProviderId,
} from '@lobechat/business-const';
import { type Pricing } from 'model-bank';
import { isReasoningBilledTwice } from 'model-bank/utils';

import {
  formatCvcCoefficient,
  formatIsolatedCoefficient,
  isolateLtr,
  rawUsdToCvcCoefficient,
} from '@/features/AicoBilling/piToken';
import { getUnitRateByName } from '@/utils/index';

const isPiPricingProvider = (provider?: string): boolean => {
  if (!provider) return false;
  if (provider === BRANDING_PROVIDER) return true;
  if (provider === DEFAULT_MANAGED_PROVIDER_ID) return true;
  return MANAGED_PROVIDER_IDS.includes(provider as ManagedProviderId);
};

export interface RowCoefficient {
  /** CVC counts thinking tokens twice for this model: the real cost exceeds `label`. */
  billedTwice: boolean;
  /** LTR-isolated, e.g. `×4` or `↑×1 ↓×4`. */
  label: string;
}

const positive = (rate?: number) => (typeof rate === 'number' && rate > 0 ? rate : undefined);

/**
 * The usage coefficient shown on a model row, in the same convention as the
 * details popup (`formatTokenCoefficient` at the server's CVC rate). Only managed
 * (π) chat models have one; direct providers keep dollar pricing, and
 * image/video/embedding models have no per-token coefficient.
 */
export const getRowCoefficient = (
  pricing: Pricing | undefined,
  provider: string | undefined,
  modelId: string | undefined,
  locale?: string,
): RowCoefficient | undefined => {
  if (!pricing || !isPiPricingProvider(provider)) return undefined;

  const input = positive(getUnitRateByName(pricing, 'textInput'));
  if (!input) return undefined;
  const output = positive(getUnitRateByName(pricing, 'textOutput'));

  const billedTwice = isReasoningBilledTwice(modelId);
  const inputCoefficient = rawUsdToCvcCoefficient(input, pricing.creditsPerUsd);

  if (!output || output === input) {
    return { billedTwice, label: formatIsolatedCoefficient(inputCoefficient, locale) };
  }

  const outputCoefficient = rawUsdToCvcCoefficient(output, pricing.creditsPerUsd);
  return {
    billedTwice,
    label: isolateLtr(
      `↑${formatCvcCoefficient(inputCoefficient, locale)} ↓${formatCvcCoefficient(outputCoefficient, locale)}`,
    ),
  };
};
