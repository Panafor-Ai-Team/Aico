/** Wallet display units are fixed, independent of provider credits and markups. */
export const WALLET_TOKENS_PER_USD = 20_000_000;
export const WALLET_TOKENS_PER_MICRO_USD = WALLET_TOKENS_PER_USD / 1_000_000;

/** Convert the original micro-USD field, even when cached π fields use a legacy scale. Keep amounts exact, including negative transaction deltas. */
export const walletTokensFromMicroUsd = (
  micro: number | bigint | string | null | undefined,
): string => (BigInt(micro ?? 0) * BigInt(WALLET_TOKENS_PER_MICRO_USD)).toString();
