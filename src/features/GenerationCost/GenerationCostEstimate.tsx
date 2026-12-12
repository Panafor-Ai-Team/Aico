'use client';

import { formatPriceByCurrency } from '@lobechat/utils';
import * as stylex from '@stylexjs/stylex';
import { memo } from 'react';

import { PiTokenIcon } from '@/features/AicoBilling/PiTokenIcon';
import {
  formatPiRate,
  isPiPricingProvider,
} from '@/features/ModelSwitchPanel/hooks/useModelDetailPanel';

const styles = stylex.create({
  amount: {
    alignItems: 'center',
    display: 'inline-flex',
    fontVariantNumeric: 'tabular-nums',
    gap: 3,
  },
});

/**
 * Pre-generation estimate: π for managed / branding providers (what the wallet
 * is charged), `$` for direct providers — the same units as the model picker.
 */
export const GenerationCostEstimate = memo<{ costUsd?: number; provider?: string }>(
  ({ costUsd, provider }) => {
    if (typeof costUsd !== 'number' || !Number.isFinite(costUsd) || costUsd <= 0) return null;

    return isPiPricingProvider(provider) ? (
      <span {...stylex.props(styles.amount)}>
        ~ {formatPiRate(costUsd)}
        <PiTokenIcon size={12} />
      </span>
    ) : (
      <span {...stylex.props(styles.amount)}>~ ${formatPriceByCurrency(costUsd)}</span>
    );
  },
);

GenerationCostEstimate.displayName = 'GenerationCostEstimate';
