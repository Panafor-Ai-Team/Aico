import { USD_TO_CNY } from '@lobechat/const/currency';
import type { Pricing } from 'model-bank';

export interface VideoSinglePriceResult {
  approximatePrice?: number;
}

/** Matches Create Video's default clip length when approximatePricePerVideo is absent. */
const DEFAULT_CLIP_SECONDS = 5;

const lowestLookupPrice = (prices: Record<string, number> | undefined) => {
  const values = Object.values(prices ?? {});
  if (values.length === 0) return undefined;
  return Math.min(...values);
};

export const resolveVideoSinglePrice = (pricing?: Pricing): VideoSinglePriceResult => {
  if (!pricing) return {};

  if (typeof pricing.approximatePricePerVideo === 'number') {
    return { approximatePrice: pricing.approximatePricePerVideo };
  }

  const videoUnit = pricing.units.find((unit) => unit.name === 'videoGeneration');
  if (!videoUnit) return {};

  const rate =
    videoUnit.strategy === 'fixed'
      ? videoUnit.rate
      : videoUnit.strategy === 'lookup'
        ? lowestLookupPrice(videoUnit.lookup.prices)
        : undefined;
  if (rate === undefined || (videoUnit.unit !== 'video' && videoUnit.unit !== 'second')) return {};

  const price = videoUnit.unit === 'second' ? rate * DEFAULT_CLIP_SECONDS : rate;
  return { approximatePrice: pricing.currency === 'CNY' ? price / USD_TO_CNY : price };
};
