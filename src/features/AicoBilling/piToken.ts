import {
  WALLET_TOKENS_PER_MICRO_USD,
  WALLET_TOKENS_PER_USD,
  walletTokensFromMicroUsd,
} from '@lobechat/business-const';

export const DEFAULT_PI_PER_USD = WALLET_TOKENS_PER_USD;
// Fallback for legacy catalog prices without provider-specific creditsPerUsd.
export const DEFAULT_CVC_TOKENS_PER_USD = 25_000_000;

let serverCvcTokensPerUsd: number | undefined;

export const getCvcTokensPerUsd = (): number => serverCvcTokensPerUsd ?? DEFAULT_CVC_TOKENS_PER_USD;

export const setCvcTokensPerUsd = (value: number | null | undefined): void => {
  const n = Number(value);
  serverCvcTokensPerUsd = Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Message and model costs can be smaller than one wallet microdollar. */
export const rawUsdToPiTokens = (rawUsd: number): number =>
  Number.isFinite(rawUsd) && rawUsd > 0
    ? Number((rawUsd * WALLET_TOKENS_PER_USD).toPrecision(15))
    : 0;

/** Recover the provider's usage coefficient independently of wallet units. */
export const rawUsdToCvcCoefficient = (
  rawUsd: number,
  cvcTokensPerUsd: number = getCvcTokensPerUsd(),
): number => {
  if (!Number.isFinite(rawUsd) || rawUsd <= 0) return 0;
  return (rawUsd * cvcTokensPerUsd) / 1_000_000;
};

// Preserve very small prices as decimals while dropping binary conversion noise.
const smallMultiplier = new Intl.NumberFormat('en-US', {
  maximumSignificantDigits: 15,
  useGrouping: false,
});

export const formatSmallMultiplier = (value: number): string => smallMultiplier.format(value);

export const formatProviderCostUsd = (cost: number): string => '$' + formatSmallMultiplier(cost);

/** Format a CVC coefficient for UI (`4×`, `0.33×`, `62.5×`). */
export const formatCvcCoefficient = (coefficient: number): string => {
  if (!Number.isFinite(coefficient) || coefficient === 0) return '0×';
  if (Math.abs(coefficient) < 0.01) return `${formatSmallMultiplier(coefficient)}×`;
  // One decimal from 10× up (keeps 62.5× / 312.5×); two decimals below 10×.
  const rounded =
    coefficient >= 10 ? Math.round(coefficient * 10) / 10 : Math.round(coefficient * 100) / 100;
  const text = Number.isInteger(rounded) ? String(rounded) : String(parseFloat(rounded.toFixed(2)));
  return `${text}×`;
};

/**
 * Coefficient for plain-text surfaces in RTL locales: without isolation the
 * trailing `×` mirrors to the wrong side (`×4`). Explicit U+2066/U+2069 escapes
 * keep the isolates visible in source.
 */
export const isolateLtr = (text: string): string => `\u2066${text}\u2069`;

export const formatIsolatedCoefficient = (coefficient: number): string =>
  isolateLtr(formatCvcCoefficient(coefficient));

/** Managed token rate as its CVC coefficient only: `$0.16/M` → `4×`. */
export const formatTokenCoefficient = (
  rawUsd: number,
  cvcTokensPerUsd: number = getCvcTokensPerUsd(),
): string => formatCvcCoefficient(rawUsdToCvcCoefficient(rawUsd, cvcTokensPerUsd));

/** Truncate compact balances to avoid overstating available credit. */
export const formatPiAmount = (pi: number | string | null | undefined): string => {
  const n = Number(pi);
  if (!Number.isFinite(n) || !n) return '0';
  if (Math.abs(n) < 1000) return formatSmallMultiplier(n);
  const millions = Math.abs(n) >= 1_000_000;
  const scale = millions ? 1_000_000 : 1000;
  return String(Math.trunc(n / (scale / 100)) / 100) + (millions ? 'M' : 'K');
};

/** Plain-text π amount for strings (tooltips, toasts, i18n sentences). */
export const formatPiTokens = (pi: number | string | null | undefined): string =>
  `${formatPiAmount(pi)} π`;

export const formatRemainingPi = (
  remainingPi: string | number | undefined,
  estimated = false,
): string => (estimated ? '≈ ' : '') + formatPiTokens(remainingPi ?? 0);

/** Reject amounts that cannot be represented exactly by the micro-USD ledger. */
export const piTokensToBilledUsdString = (pi: number): string | null => {
  if (!Number.isSafeInteger(pi) || pi <= 0 || pi % WALLET_TOKENS_PER_MICRO_USD !== 0) return null;
  return (pi / WALLET_TOKENS_PER_USD).toFixed(6);
};

/** Match the server's whole-microdollar conversion for a toman top-up. */
export const previewPiFromToman = (toman?: number, tomanPerUsd?: number): string => {
  if (
    !toman ||
    !tomanPerUsd ||
    toman < 0 ||
    tomanPerUsd < 0 ||
    !Number.isSafeInteger(toman) ||
    !Number.isSafeInteger(tomanPerUsd)
  )
    return '—';
  const microUsd = (BigInt(toman) * 1_000_000n) / BigInt(tomanPerUsd);
  return formatPiTokens(walletTokensFromMicroUsd(microUsd));
};

export const previewPiFromUsd = (usd?: number): string =>
  usd && Number.isFinite(usd) && usd > 0
    ? formatPiTokens(rawUsdToPiTokens(Number(usd.toFixed(6))))
    : '—';
