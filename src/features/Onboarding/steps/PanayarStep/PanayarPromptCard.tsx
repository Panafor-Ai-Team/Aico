'use client';

import { Button, Flexbox, Icon, Text } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import {
  BotIcon,
  CheckIcon,
  CopyIcon,
  PlugIcon,
  PlusIcon,
  SparklesIcon,
  ZapIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { PanayarRecommendationItem } from './recommendations';
import { styles } from './style';

interface PanayarPromptCardProps {
  addedRecIds: readonly string[];
  copied: boolean;
  isFinishing: boolean;
  onCopy: () => void;
  onRestart: () => void;
  onToggleRec: (item: PanayarRecommendationItem) => void;
  onUsePrompt: () => void;
  prompt: string;
  recommendations: readonly PanayarRecommendationItem[];
  workExample: string;
}

const PanayarPromptCard = ({
  addedRecIds,
  copied,
  isFinishing,
  onCopy,
  onRestart,
  onToggleRec,
  onUsePrompt,
  prompt,
  recommendations,
  workExample,
}: PanayarPromptCardProps) => {
  const { t } = useTranslation('onboarding');

  return (
    <Flexbox gap={12}>
      <Flexbox gap={4}>
        <Text fontSize={12} type={'secondary'} weight={500}>
          {t('panayar.result.exampleHeading')}
        </Text>
        <Text fontSize={14} type={'secondary'}>
          {workExample}
        </Text>
      </Flexbox>

      <div {...stylex.props(styles.promptBlock)}>
        <div {...stylex.props(styles.promptHead)}>
          <Text fontSize={12} type={'secondary'} weight={500}>
            {t('panayar.result.promptHeading')}
          </Text>
          <Flexbox horizontal align={'center'} gap={6}>
            <Button
              icon={copied ? CheckIcon : CopyIcon}
              size={'small'}
              variant={'ghost'}
              {...stylex.props(styles.copyBtn, copied && styles.copyBtnCopied)}
              onClick={onCopy}
            >
              {copied ? t('panayar.result.copied') : t('panayar.result.copy')}
            </Button>
            <Button
              disabled={isFinishing}
              icon={SparklesIcon}
              loading={isFinishing}
              size={'small'}
              variant={'primary'}
              onClick={onUsePrompt}
            >
              {t('panayar.result.usePrompt')}
            </Button>
          </Flexbox>
        </div>
        <pre dir={'auto'} {...stylex.props(styles.promptBody)}>
          {prompt}
        </pre>
      </div>

      {recommendations.length > 0 && (
        <div {...stylex.props(styles.recSection)}>
          <Text fontSize={12} type={'secondary'} weight={500}>
            {t('panayar.recommendations.heading')}
          </Text>
          <div {...stylex.props(styles.recList)}>
            {recommendations.map((item) => {
              const added = addedRecIds.includes(item.id);
              const kindIcon =
                item.kind === 'agent' ? BotIcon : item.kind === 'skill' ? ZapIcon : PlugIcon;
              const title = item.titleOverride || t(item.titleKey as any);
              const subtitle = item.subtitleOverride || t(item.subtitleKey as any);
              const kindLabel = t(`panayar.recommendations.kinds.${item.kind}` as any);
              const actionLabel = added
                ? item.kind === 'connection'
                  ? t('panayar.recommendations.saved')
                  : t('panayar.recommendations.added')
                : item.kind === 'connection'
                  ? t('panayar.recommendations.saveConnection')
                  : t('panayar.recommendations.add');

              return (
                <div
                  key={item.id}
                  {...stylex.props(styles.recRow, added && styles.recRowAdded)}
                >
                  <div {...stylex.props(styles.recMain)}>
                    <span aria-hidden={'true'} {...stylex.props(styles.recIcon)}>
                      <Icon icon={kindIcon} size={15} />
                    </span>
                    <div {...stylex.props(styles.recInfo)}>
                      <div {...stylex.props(styles.recTitleLine)}>
                        <span {...stylex.props(styles.recTitle)}>{title}</span>
                        <span {...stylex.props(styles.recKindTag)}>{kindLabel}</span>
                      </div>
                      <span {...stylex.props(styles.recSub)}>{subtitle}</span>
                    </div>
                  </div>
                  <button
                    aria-pressed={added}
                    type={'button'}
                    {...stylex.props(styles.recAddBtn, added && styles.recAddBtnAdded)}
                    onClick={() => onToggleRec(item)}
                  >
                    <Icon icon={added ? CheckIcon : PlusIcon} size={13} />
                    <span>{actionLabel}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div {...stylex.props(styles.suggestionsRow)}>
        <button
          type={'button'}
          {...stylex.props(styles.chatPill, styles.chatPillDashed)}
          onClick={onRestart}
        >
          {t('panayar.result.tryAnother')}
        </button>
      </div>
    </Flexbox>
  );
};

export default PanayarPromptCard;
