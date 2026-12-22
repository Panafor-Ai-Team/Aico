/** Wallet display units are fixed, independent of provider credits and markups. */
export const WALLET_TOKENS_PER_USD = 20_000_000;
export const WALLET_TOKENS_PER_MICRO_USD = WALLET_TOKENS_PER_USD / 1_000_000;

/** Convert the original micro-USD field, even when cached π fields use a legacy scale. Keep amounts exact, including negative transaction deltas. */
export const walletTokensFromMicroUsd = (
  micro: number | bigint | string | null | undefined,
): string => (BigInt(micro ?? 0) * BigInt(WALLET_TOKENS_PER_MICRO_USD)).toString();

export type CreditUnit = 'pi' | 'usd';

/** Use the active viewer's organization role, never the viewed member's role. */
export const creditUnit = (role: string | undefined): CreditUnit =>
  role === 'owner' || role === 'admin' ? 'usd' : 'pi';

/** Signed decimal dollars for forms and exports, without floating-point rounding. */
export const usdFromMicroUsd = (micro: string | number | bigint): string => {
  const value = BigInt(micro);
  const digits = (value < 0n ? -value : value).toString().padStart(7, '0');
  const fraction = digits.slice(-6).replace(/0+$/, '');
  return (value < 0n ? '-' : '') + digits.slice(0, -6) + (fraction ? '.' + fraction : '');
};
