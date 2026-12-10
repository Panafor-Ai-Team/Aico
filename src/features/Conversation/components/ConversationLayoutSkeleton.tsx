'use client';

import { createStaticStyles, cssVar, Flexbox } from '@lobehub/ui';
import { memo } from 'react';

import { SkeletonBar } from '@/components/Skeleton';

import WideScreenContainer from '../../WideScreenContainer';
import SkeletonList from './SkeletonList';

const styles = createStaticStyles(({ css }) => ({
  composer: css`
    overflow: hidden;

    height: 106px;
    border: 1px solid ${cssVar.colorFill};
    border-radius: ${cssVar.borderRadiusLG};

    background: ${cssVar.colorBgElevated};
    box-shadow: 0 4px 4px color-mix(in srgb, #000 4%, transparent);
  `,
}));

/**
 * Same-shape stand-in for a conversation while its route chunk loads: the
 * message skeleton above a composer-sized box. A branded spinner here made the
 * chat box feel like it loaded in two steps; this keeps the final layout in place.
 */
const ConversationLayoutSkeleton = memo(() => (
  <Flexbox aria-busy flex={1} height={'100%'} style={{ minHeight: 0, overflow: 'hidden' }}>
    <SkeletonList />
    <WideScreenContainer flex={'none'} paddingBlock={'0 8px'} paddingInline={16}>
      <Flexbox className={styles.composer} data-testid={'conversation-composer-skeleton'}>
        <Flexbox flex={1} paddingBlock={'12px 8px'} paddingInline={12}>
          <SkeletonBar height={14} width={'38%'} />
        </Flexbox>
        <Flexbox
          horizontal
          align={'center'}
          height={40}
          justify={'space-between'}
          paddingInline={8}
        >
          <Flexbox horizontal gap={6}>
            <SkeletonBar height={28} radius={14} width={28} />
            <SkeletonBar height={28} radius={14} width={28} />
          </Flexbox>
          <SkeletonBar height={32} radius={16} width={64} />
        </Flexbox>
      </Flexbox>
    </WideScreenContainer>
  </Flexbox>
));

ConversationLayoutSkeleton.displayName = 'ConversationLayoutSkeleton';

export default ConversationLayoutSkeleton;
