import { walletTokensFromMicroUsd } from '@lobechat/business-const';
import { cvcMultiplierToPricing } from '@lobechat/model-runtime';
import { afterEach, describe, expect, it } from 'vitest';

import {
  formatCvcCoefficient,
  formatIsolatedCoefficient,
  formatPiAmount,
  formatPiTokens,
  formatProviderCostUsd,
  formatRemainingPi,
  formatTokenCoefficient,
  getCvcTokensPerUsd,
  piTokensToBilledUsdString,
  previewPiFromToman,
  previewPiFromUsd,
  previewUsdFromToman,
  rawUsdToCvcCoefficient,
  rawUsdToPiTokens,
  setCvcTokensPerUsd,
} from './piToken';

describe('piToken rate formatting', () => {
  it('maps catalog USD rates to CVC coefficient (1× ≈ $0.04/M)', () => {
    expect(rawUsdToCvcCoefficient(0.04)).toBe(1);
    expect(rawUsdToCvcCoefficient(0.16)).toBe(4);
    expect(rawUsdToCvcCoefficient(0.28)).toBeCloseTo(7);
    expect(rawUsdToPiTokens(0.16)).toBe(3_200_000);
  });

  it.each([0, 0.000125, 1.5, 62.5])('puts the sign before %s in English and Persian', (rate) => {
    expect(formatCvcCoefficient(rate, 'en-US')).toBe(`×${rate}`);
    expect(formatCvcCoefficient(rate, 'fa-IR')).toBe(`×${rate}`);
    expect(formatIsolatedCoefficient(rate, 'fa')).toBe(`\u2066×${rate}\u2069`);
    expect(formatIsolatedCoefficient(rate, 'en')).toBe(`\u2066×${rate}\u2069`);
  });

  it('formats token rates as a coefficient only', () => {
    expect(formatCvcCoefficient(4)).toBe('4×');
    expect(formatCvcCoefficient(0.33)).toBe('0.33×');
    expect(formatCvcCoefficient(62.5)).toBe('62.5×');
    expect(formatTokenCoefficient(0.16)).toBe('4×');
    expect(formatTokenCoefficient(0.08)).toBe('2×');
    expect(formatTokenCoefficient(2.5)).toBe('62.5×');
  });

  it.each([0.001, 0.00999, 0.000125, 0.0000001])('preserves %s× in managed prices', (rate) => {
    const text = rate === 1e-7 ? '0.0000001' : String(rate);
    expect(formatCvcCoefficient(rate)).toBe(`${text}×`);
    expect(formatTokenCoefficient(rate / 25)).toBe(`${text}×`);
    expect(formatIsolatedCoefficient(rate)).toBe(`\u2066${text}×\u2069`);
  });

  it('formats π amounts without the symbol for adjacent suffix display', () => {
    expect(formatPiAmount(50)).toBe('50');
    expect(formatPiAmount(1250)).toBe('1.25K');
    expect(formatPiAmount(0.5)).toBe('0.5');
    expect(formatPiAmount(0)).toBe('0');
    expect(formatPiAmount('abc')).toBe('0');
    expect(formatPiTokens(1250)).toBe('1.25K π');
  });
});

describe('fixed wallet token units', () => {
  afterEach(() => setCvcTokensPerUsd(undefined));

  it('converts billed dollars independently of the provider catalog', () => {
    setCvcTokensPerUsd(50_000_000);
    expect(rawUsdToPiTokens(1)).toBe(20_000_000);
    expect(rawUsdToPiTokens(0.09)).toBe(1_800_000);
    expect(formatPiTokens(rawUsdToPiTokens(0.088514))).toBe('1.77M π');
    expect(formatTokenCoefficient(0.02)).toBe('1×');
  });

  it.each([
    [0.001, '0.001'],
    [999, '999'],
    [1000, '1K'],
    [-12345, '-12.34K'],
    [999_999, '999.99K'],
    [1_000_000, '1M'],
    ['-1800000', '-1.8M'],
    [1_000_000_000, '1000M'],
  ] as const)('formats %s without rounding up to the next unit', (amount, label) => {
    expect(formatPiAmount(amount)).toBe(label);
  });

  it('distinguishes provider pricing from an estimated or settled wallet balance', () => {
    expect(formatProviderCostUsd(0.8)).toBe('$0.8');
    expect(formatProviderCostUsd(0.0000001)).toBe('$0.0000001');
    expect(formatRemainingPi('20000000', true)).toBe('≈ 20M π');
    expect(formatRemainingPi('20000000')).toBe('20M π');
  });

  it('matches top-up previews to the submitted six-decimal USD amount', () => {
    expect(previewPiFromUsd(0.09)).toBe('1.8M π');
    expect(previewPiFromUsd(0.0000019)).toBe('40 π');
    expect(previewPiFromToman(4500, 50_000)).toBe('1.8M π');
    expect(previewPiFromToman(1, 60_000)).toBe('320 π');
    expect(previewPiFromToman(1, 0)).toBe('—');
    expect(previewUsdFromToman(4500, 50_000)).toBe('0.09');
    expect(previewUsdFromToman(1, 60_000)).toBe('0.000016');
    expect(previewUsdFromToman(1, 0)).toBe('—');
  });

  it('round-trips an older server wallet without using the legacy display units', () => {
    const wallet = { balanceMicroUsd: '1000000', balancePi: '20000' };
    const tokens = walletTokensFromMicroUsd(wallet.balanceMicroUsd);
    expect(formatPiAmount(tokens)).toBe('20M');
    expect(piTokensToBilledUsdString(Number(tokens))).toBe('1.000000');
    expect(walletTokensFromMicroUsd(-1)).toBe('-20');
    expect(walletTokensFromMicroUsd('9007199254740993')).toBe('180143985094819860');
  });

  it('preserves the exact member budget across display and submission', () => {
    expect(piTokensToBilledUsdString(20_000_000)).toBe('1.000000');
    expect(piTokensToBilledUsdString(1_800_000)).toBe('0.090000');
    expect(piTokensToBilledUsdString(1_770_280)).toBe('0.088514');
    expect(piTokensToBilledUsdString(20)).toBe('0.000001');
  });

  it.each([0, -20, 19, 21, 1000.5, Number.NaN, 1e17])(
    'rejects inexact or invalid allocations of %s tokens',
    (pi) => {
      expect(piTokensToBilledUsdString(pi)).toBeNull();
    },
  );
});

describe('shown coefficient equals the CVC multiplier', () => {
  afterEach(() => setCvcTokensPerUsd(undefined));

  // CVC publishes a `multiplier`; we store it as a USD rate and show it back.
  // Whatever the multiplier, the picker must show exactly what CVC published.
  const published = [0.05, 0.3, 0.33, 1, 1.25, 2, 4, 62.5];

  it.each(published)('round-trips %s× through the stored catalog price', (multiplier) => {
    const rate = (cvcMultiplierToPricing(multiplier)?.units[0] as { rate: number }).rate;
    expect(rawUsdToCvcCoefficient(rate)).toBeCloseTo(multiplier, 9);
    expect(formatTokenCoefficient(rate)).toBe(formatCvcCoefficient(multiplier));
  });

  it('follows the server CVC rate when it is not the 25M default', () => {
    setCvcTokensPerUsd(50_000_000);
    // 50M tokens/$ halves the USD price of a 1× model; the shown multiplier must stay 1×.
    expect(getCvcTokensPerUsd()).toBe(50_000_000);
    expect(formatTokenCoefficient(0.02)).toBe('1×');
  });

  it('falls back to the default for an invalid server value', () => {
    setCvcTokensPerUsd(0);
    expect(getCvcTokensPerUsd()).toBe(25_000_000);
    setCvcTokensPerUsd(Number.NaN);
    expect(getCvcTokensPerUsd()).toBe(25_000_000);
  });
});

describe('formatIsolatedCoefficient', () => {
  it('keeps the multiplier in one format and LTR-isolates it for RTL text', () => {
    // Admin screens used `x1.5` and `1.20x`; one `N×` everywhere, isolated so the
    // trailing × cannot mirror to `×4` in fa-IR.
    expect(formatIsolatedCoefficient(1.5)).toBe('\u20661.5×\u2069');
    expect(formatIsolatedCoefficient(1.2)).toBe('\u20661.2×\u2069');
    expect(formatIsolatedCoefficient(4)).toBe('\u20664×\u2069');
  });
});
