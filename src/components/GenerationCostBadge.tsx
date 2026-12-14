'use client';

import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { formatMessageCostUsd } from '@/features/Conversation/Messages/components/resolveMessageCost';

const styles = stylex.create({
  badge: {
    backgroundColor: cssVar.colorBgElevated,
    borderRadius: 6,
    color: cssVar.colorText,
    fontSize: 11,
    fontVariantNumeric: 'tabular-nums',
    fontWeight: 600,
    insetBlockEnd: 8,
    insetInlineStart: 8,
    paddingBlock: 2,
    paddingInline: 6,
    position: 'absolute',
    zIndex: 5,
  },
});

export const GenerationCostBadge = memo<{ costUsd?: number; namespace?: 'image' | 'video' }>(
  ({ costUsd, namespace = 'image' }) => {
    const { t } = useTranslation(namespace);
    if (typeof costUsd !== 'number' || !Number.isFinite(costUsd)) return null;

    return (
      <span {...stylex.props(styles.badge)} title={t('generation.cost')}>
        {formatMessageCostUsd(costUsd)}
      </span>
    );
  },
);

GenerationCostBadge.displayName = 'GenerationCostBadge';
