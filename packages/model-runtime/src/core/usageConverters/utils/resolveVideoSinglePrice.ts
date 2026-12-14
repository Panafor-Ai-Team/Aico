import { USD_TO_CNY } from '@lobechat/const/currency';
import type { Pricing } from 'model-bank';

import type { VideoGenerationParams, VideoRequestPricingInputs } from './computeVideoCost';
import { computeVideoRequestCost } from './computeVideoCost';

export interface VideoSinglePriceResult {
  /**
   * Hold for models priced by reported usage: an estimate from metered inputs when available,
   * otherwise the configured `approximatePricePerVideo`
   */
  approximatePrice?: number;
  /**
   * Exact price of the request, set only when every pricing unit is known before generation
   * (see `computeVideoRequestCost`); such a request is charged this amount without adjustment.
   */
  price?: number;
}

/** Matches Create Video's default clip length when approximatePricePerVideo is absent. */
const DEFAULT_CLIP_SECONDS = 5;

const lowestLookupPrice = (prices: Record<string, number> | undefined) => {
  const values = Object.values(prices ?? {});
  if (values.length === 0) return undefined;
  return Math.min(...values);
};

/**
 * Resolve the per-request video price used for budget holds and price display.
 */
export const resolveVideoSinglePrice = (
  pricing?: Pricing,
  params?: VideoGenerationParams,
  inputs?: VideoRequestPricingInputs,
): VideoSinglePriceResult => {
  if (!pricing) return {};

  const result: VideoSinglePriceResult = {};
  if (typeof pricing.approximatePricePerVideo === 'number') {
    result.approximatePrice = pricing.approximatePricePerVideo;
  }

  if (params) {
    const requestCost = computeVideoRequestCost(pricing, params, inputs);
    if (requestCost) result.price = requestCost.totalCost;

    // Output tokens that follow an input image are only estimated: size the hold with them, while
    // the charge follows the generated video.
    if (!requestCost && inputs?.estimatedOutputTokens !== undefined) {
      const estimate = computeVideoRequestCost(pricing, params, {
        ...inputs,
        outputTokens: inputs.estimatedOutputTokens,
      });
      if (estimate) result.approximatePrice = estimate.totalCost;
    }
  }

  if (result.price !== undefined || result.approximatePrice !== undefined) {
    return result;
  }

  const videoUnit = pricing.units.find((unit) => unit.name === 'videoGeneration');
  if (!videoUnit) return result;

  const rate =
    videoUnit.strategy === 'fixed'
      ? videoUnit.rate
      : videoUnit.strategy === 'lookup'
        ? lowestLookupPrice(videoUnit.lookup.prices)
        : undefined;
  if (rate === undefined || (videoUnit.unit !== 'video' && videoUnit.unit !== 'second')) {
    return result;
  }

  const price = videoUnit.unit === 'second' ? rate * DEFAULT_CLIP_SECONDS : rate;
  return { approximatePrice: pricing.currency === 'CNY' ? price / USD_TO_CNY : price };
};
