import { walletTokensFromMicroUsd } from '@lobechat/business-const';

import type { AicoPersonalBillingSource } from '@/features/AicoBilling';
import { formatPiAmount, formatPiTokens } from '@/features/AicoBilling/piToken';

export interface WalletDisplayInput {
  /** Cumulative billed credit, in microdollars. */
  balanceMicroUsd: number | string | null | undefined;
  personal: AicoPersonalBillingSource | undefined;
}

export interface WalletDisplay {
  paidInPi: string;
  /**
   * Bare amount (no symbol) — the page renders the π coin next to it.
   * `null` means "we could not compute it" — render an explicit unknown, not a zero.
   */
  remainingPi: string | null;
  /** The remaining figures are a held fallback, not a live reading (FIN-018). */
  stale: boolean;
}

/**
 * What the wallet page is allowed to show (π tokens).
 *
 * Paid-in π comes from cumulative billed credit. Remaining π comes only from
 * `personal.remainingPi` — never fall back to the deposit total.
 */
export const resolveWalletDisplay = ({
  balanceMicroUsd,
  personal,
}: WalletDisplayInput): WalletDisplay => ({
  paidInPi: formatPiTokens(walletTokensFromMicroUsd(balanceMicroUsd)),
  remainingPi: personal
    ? (personal.remainingEstimated ? '≈ ' : '') + formatPiAmount(personal.remainingPi ?? 0)
    : null,
  stale: Boolean(personal && !personal.usageKnown),
});
