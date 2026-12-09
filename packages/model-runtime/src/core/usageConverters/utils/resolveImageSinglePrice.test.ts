import type { Pricing } from 'model-bank';
import { describe, expect, it } from 'vitest';

import { resolveImagePriceMultiplier, resolveImageSinglePrice } from './resolveImageSinglePrice';

const tokenPricing: Pricing = {
  approximatePricePerImage: 0.035,
  units: [{ name: 'imageOutput', rate: 34.8, strategy: 'fixed', unit: 'millionTokens' }],
};

describe('resolveImagePriceMultiplier', () => {
  it('counts static output as one image', () => {
    expect(resolveImagePriceMultiplier()).toBe(1);
    expect(resolveImagePriceMultiplier({ frameCount: 64, outputFormat: 'png' })).toBe(1);
  });

  it('scales GIF output with its frame count, never below one image', () => {
    expect(resolveImagePriceMultiplier({ frameCount: 14, outputFormat: 'gif' })).toBe(2);
    expect(resolveImagePriceMultiplier({ frameCount: 2, outputFormat: 'gif' })).toBe(1);
  });

  it('counts a GIF without a frame count as one image', () => {
    expect(resolveImagePriceMultiplier({ outputFormat: 'gif' })).toBe(1);
  });
});

describe('resolveImageSinglePrice', () => {
  it('returns the approximate price for static output', () => {
    expect(resolveImageSinglePrice(tokenPricing)).toEqual({ approximatePrice: 0.035 });
  });

  it('raises the approximate price for multi-frame GIF output', () => {
    const { approximatePrice } = resolveImageSinglePrice(tokenPricing, {
      frameCount: 70,
      outputFormat: 'gif',
    });

    expect(approximatePrice).toBeCloseTo(0.35);
  });

  it('keeps fixed per-image prices unchanged', () => {
    const pricing: Pricing = {
      units: [{ name: 'imageGeneration', rate: 0.04, strategy: 'fixed', unit: 'image' }],
    };

    expect(resolveImageSinglePrice(pricing)).toEqual({ price: 0.04 });
    expect(resolveImageSinglePrice(pricing, { frameCount: 70, outputFormat: 'gif' })).toEqual({
      price: 0.04,
    });
  });

  it('uses a 1MP reference for megapixel units instead of inventing a per-image SKU', () => {
    const pricing: Pricing = {
      units: [{ name: 'imageGeneration', rate: 0.03, strategy: 'fixed', unit: 'megapixel' }],
    };

    expect(resolveImageSinglePrice(pricing).price).toBeCloseTo(0.03 * ((1024 * 1024) / 1_000_000));
  });

  it('uses the lowest lookup price as the approximate amount', () => {
    const pricing: Pricing = {
      units: [
        {
          lookup: {
            prices: { low_1K: 0.04, medium_2K: 0.08 },
            pricingParams: ['quality', 'resolution'],
          },
          name: 'imageGeneration',
          strategy: 'lookup',
          unit: 'image',
        },
      ],
    };

    expect(resolveImageSinglePrice(pricing)).toEqual({ approximatePrice: 0.04 });
  });

  it('estimates an approximate per-image price from a token-priced imageOutput rate', () => {
    const pricing: Pricing = {
      units: [{ name: 'imageOutput', rate: 40, strategy: 'fixed', unit: 'millionTokens' }],
    };

    // 40 USD / million tokens * 1290 tokens/image (documented default) / 1_000_000
    expect(resolveImageSinglePrice(pricing).approximatePrice).toBeCloseTo((40 * 1290) / 1_000_000);
    expect(resolveImageSinglePrice(pricing).price).toBeUndefined();
  });

  it('returns nothing when there is no imageGeneration or token-priced imageOutput unit', () => {
    const pricing: Pricing = {
      units: [{ name: 'textInput', rate: 1, strategy: 'fixed', unit: 'millionTokens' }],
    };

    expect(resolveImageSinglePrice(pricing)).toEqual({});
  });

  it('prefers approximatePricePerImage when set', () => {
    const pricing: Pricing = {
      approximatePricePerImage: 0.04,
      units: [{ name: 'imageGeneration', rate: 0.08, strategy: 'fixed', unit: 'image' }],
    };

    expect(resolveImageSinglePrice(pricing)).toEqual({ approximatePrice: 0.04 });
  });
});
