import type { AiModelType, Pricing, PricingUnitName } from 'model-bank';

import {
  formatPiTokens,
  formatTokenCoefficient,
  isolateLtr,
  rawUsdToPiTokens,
} from '@/features/AicoBilling/piToken';
import { formatPriceByCurrency } from '@/utils/format';
import {
  getAudioInputUnitRate,
  getAudioOutputUnitRate,
  getTextInputUnitRate,
  getTextOutputUnitRate,
} from '@/utils/pricing';

type PricingLabelKey =
  | 'providerModels.item.pricing.audioOutputTokens'
  | 'providerModels.item.pricing.credits.audioOutputTokens'
  | 'providerModels.item.pricing.credits.coefficient'
  | 'providerModels.item.pricing.credits.image'
  | 'providerModels.item.pricing.credits.inputCharts'
  | 'providerModels.item.pricing.credits.inputMinutes'
  | 'providerModels.item.pricing.credits.inputTokens'
  | 'providerModels.item.pricing.credits.outputTokens'
  | 'providerModels.item.pricing.credits.second'
  | 'providerModels.item.pricing.credits.song'
  | 'providerModels.item.pricing.image'
  | 'providerModels.item.pricing.inputCharts'
  | 'providerModels.item.pricing.inputMinutes'
  | 'providerModels.item.pricing.inputTokens'
  | 'providerModels.item.pricing.outputTokens'
  | 'providerModels.item.pricing.second'
  | 'providerModels.item.pricing.song';

type Translate = (key: PricingLabelKey, options: { amount: string }) => string;

export interface FormatModelPricingOptions {
  /** Managed provider prices render as CVC coefficients (token units) or π (non-token units), never `$`. */
  isManagedPricing?: boolean;
  locale?: string;
}

const findUnit = (pricing: Pricing, name: PricingUnitName) =>
  pricing.units?.find((unit) => unit.name === name);

const formatManagedTokenRate = (rate: number, pricing: Pricing, locale?: string) =>
  isolateLtr(formatTokenCoefficient(rate, pricing.creditsPerUsd, locale));
const formatManagedPiRate = (rate: number) => isolateLtr(formatPiTokens(rawUsdToPiTokens(rate)));

const getImageUnitRate = (pricing: Pricing): number | undefined => {
  if (typeof pricing.approximatePricePerImage === 'number') return pricing.approximatePricePerImage;
  const imageUnit = findUnit(pricing, 'imageGeneration');
  if (imageUnit?.strategy === 'fixed' && imageUnit.unit === 'image') return imageUnit.rate;
  return undefined;
};

const formatTTSPricing = (
  pricing: Pricing,
  t: Translate,
  options: FormatModelPricingOptions,
): (string | false)[] => {
  const { isManagedPricing } = options;
  const formatToken = (rate: number) =>
    isManagedPricing
      ? formatManagedTokenRate(rate, pricing, options.locale)
      : formatPriceByCurrency(rate, pricing.currency);
  const formatChars = (rate: number) =>
    isManagedPricing ? formatManagedPiRate(rate) : formatPriceByCurrency(rate, pricing.currency);

  // TTS bills the input text, per million characters (tts-1, MiniMax speech) or per
  // million tokens (gpt-4o-mini-tts, which also bills the generated audio tokens).
  const textInputRate = getTextInputUnitRate(pricing);
  if (typeof textInputRate === 'number') {
    const audioOutputRate = getAudioOutputUnitRate(pricing);
    const charBased = findUnit(pricing, 'textInput')?.unit === 'millionCharacters';

    return [
      t(
        charBased
          ? isManagedPricing
            ? 'providerModels.item.pricing.credits.inputCharts'
            : 'providerModels.item.pricing.inputCharts'
          : isManagedPricing
            ? 'providerModels.item.pricing.credits.inputTokens'
            : 'providerModels.item.pricing.inputTokens',
        { amount: charBased ? formatChars(textInputRate) : formatToken(textInputRate) },
      ),
      typeof audioOutputRate === 'number' &&
        t(
          isManagedPricing
            ? 'providerModels.item.pricing.credits.audioOutputTokens'
            : 'providerModels.item.pricing.audioOutputTokens',
          { amount: formatToken(audioOutputRate) },
        ),
    ];
  }

  // Legacy custom models stored their per-character price as audioInput.
  const legacyRate = getAudioInputUnitRate(pricing);
  return [
    typeof legacyRate === 'number' &&
      t(
        isManagedPricing
          ? 'providerModels.item.pricing.credits.inputCharts'
          : 'providerModels.item.pricing.inputCharts',
        { amount: formatChars(legacyRate) },
      ),
  ];
};

/**
 * Price lines shown under a model in the provider model list.
 */
export const formatModelPricingLabels = (
  type: AiModelType | undefined,
  pricing: Pricing | undefined,
  t: Translate,
  options: FormatModelPricingOptions = {},
): string[] => {
  if (!pricing) return [];

  const isManagedPricing = Boolean(options.isManagedPricing);
  const formatToken = (rate: number) =>
    isManagedPricing
      ? formatManagedTokenRate(rate, pricing, options.locale)
      : formatPriceByCurrency(rate, pricing.currency);
  const formatUnit = (rate: number) =>
    isManagedPricing ? formatManagedPiRate(rate) : formatPriceByCurrency(rate, pricing.currency);
  let labels: (string | false)[];

  switch (type) {
    case 'chat': {
      const inputRate = getTextInputUnitRate(pricing);
      const outputRate = getTextOutputUnitRate(pricing);
      if (
        isManagedPricing &&
        typeof inputRate === 'number' &&
        typeof outputRate === 'number' &&
        inputRate === outputRate
      ) {
        labels = [
          t('providerModels.item.pricing.credits.coefficient', {
            amount: formatToken(inputRate),
          }),
        ];
        break;
      }

      labels = [
        typeof inputRate === 'number' &&
          t(
            isManagedPricing
              ? 'providerModels.item.pricing.credits.inputTokens'
              : 'providerModels.item.pricing.inputTokens',
            { amount: formatToken(inputRate) },
          ),
        typeof outputRate === 'number' &&
          t(
            isManagedPricing
              ? 'providerModels.item.pricing.credits.outputTokens'
              : 'providerModels.item.pricing.outputTokens',
            { amount: formatToken(outputRate) },
          ),
      ];
      break;
    }
    // Decision models bill input tokens only.
    case 'decision':
    case 'embedding': {
      const inputRate = getTextInputUnitRate(pricing);
      labels = [
        typeof inputRate === 'number' &&
          t(
            isManagedPricing
              ? 'providerModels.item.pricing.credits.inputTokens'
              : 'providerModels.item.pricing.inputTokens',
            { amount: formatToken(inputRate) },
          ),
      ];
      break;
    }
    case 'image': {
      const imageRate = getImageUnitRate(pricing);
      labels = [
        typeof imageRate === 'number' &&
          t(
            isManagedPricing
              ? 'providerModels.item.pricing.credits.image'
              : 'providerModels.item.pricing.image',
            { amount: formatUnit(imageRate) },
          ),
      ];
      break;
    }
    case 'tts': {
      labels = formatTTSPricing(pricing, t, options);
      break;
    }
    case 'asr': {
      const inputRate = getAudioInputUnitRate(pricing);
      labels = [
        typeof inputRate === 'number' &&
          t(
            isManagedPricing
              ? 'providerModels.item.pricing.credits.inputMinutes'
              : 'providerModels.item.pricing.inputMinutes',
            { amount: formatUnit(inputRate) },
          ),
      ];
      break;
    }
    case 'text2music': {
      const songRate = findUnit(pricing, 'musicGeneration');
      // Billed per song, or per second of generated audio (MiniMax Music 3, ACE-Step on fal)
      labels = [
        songRate?.strategy === 'fixed' &&
          (songRate.unit === 'song' || songRate.unit === 'second') &&
          t(
            songRate.unit === 'song'
              ? isManagedPricing
                ? 'providerModels.item.pricing.credits.song'
                : 'providerModels.item.pricing.song'
              : isManagedPricing
                ? 'providerModels.item.pricing.credits.second'
                : 'providerModels.item.pricing.second',
            { amount: formatUnit(songRate.rate) },
          ),
      ];
      break;
    }
    default: {
      labels = [];
    }
  }

  return labels.filter(Boolean) as string[];
};
