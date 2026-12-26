'use client';

import { Button, Flexbox, Icon, Text } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import isEqual from 'fast-deep-equal';
import {
  BotIcon,
  CheckIcon,
  CopyIcon,
  Loader2Icon,
  PlugIcon,
  PlusIcon,
  SparklesIcon,
  ZapIcon,
} from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { useToolStore } from '@/store/tool';
import {
  type ComposioServer,
  ComposioServerStatus,
  composioStoreSelectors,
} from '@/store/tool/slices/composioStore';

import { useComposioOAuth } from '../../components/ComposioServerList/hooks/useComposioOAuth';
import { useComposioServerActions } from '../../components/ComposioServerList/hooks/useComposioServerActions';
import type { PanayarRecommendationItem } from './recommendations';
import { styles } from './style';

interface PanayarConnectionRowProps {
  item: PanayarRecommendationItem;
  server?: ComposioServer;
}

const PanayarConnectionRow = memo<PanayarConnectionRowProps>(({ item, server }) => {
  const { t } = useTranslation('onboarding');
  const { cancelOAuthWindow, isWaitingAuth, openOAuthWindow, prepareOAuthWindow } =
    useComposioOAuth({
      serverStatus: server?.status,
    });

  const { handleConnect, handleReauthorize, isConnecting } = useComposioServerActions({
    appSlug: item.appSlug || item.identifier || item.id,
    identifier: item.identifier || item.id,
    label: item.title,
    onAuthRequired: openOAuthWindow,
    onBeforeAuth: prepareOAuthWindow,
    onCancelAuth: cancelOAuthWindow,
    server,
  });

  const isConnected = server?.status === ComposioServerStatus.ACTIVE;
  const isPending = isConnecting || isWaitingAuth;
  const needsReauth =
    server?.status === ComposioServerStatus.PENDING_AUTH ||
    server?.status === ComposioServerStatus.ERROR;

  const handleClick = () => {
    if (isConnected || isPending) return;
    if (!server) {
      void handleConnect();
    } else if (needsReauth) {
      void handleReauthorize();
    }
  };

  return (
    <div {...stylex.props(styles.recRow, isConnected && styles.recRowAdded)}>
      <div {...stylex.props(styles.recMain)}>
        <span aria-hidden={'true'} {...stylex.props(styles.recIcon)}>
          <Icon icon={PlugIcon} size={15} />
        </span>
        <div {...stylex.props(styles.recInfo)}>
          <div {...stylex.props(styles.recTitleLine)}>
            <span {...stylex.props(styles.recTitle)}>{item.title}</span>
            <span {...stylex.props(styles.recKindTag)}>
              {t('panayar.recommendations.kinds.connection')}
            </span>
          </div>
          {item.description && <span {...stylex.props(styles.recSub)}>{item.description}</span>}
        </div>
      </div>
      <button
        aria-pressed={isConnected}
        disabled={isConnected || isPending}
        type={'button'}
        {...stylex.props(styles.recAddBtn, isConnected && styles.recAddBtnAdded)}
        onClick={handleClick}
      >
        <Icon icon={isConnected ? CheckIcon : isPending ? Loader2Icon : PlusIcon} size={13} />
        <span>
          {isConnected
            ? t('panayar.recommendations.connected')
            : t('panayar.recommendations.connect')}
        </span>
      </button>
    </div>
  );
});

PanayarConnectionRow.displayName = 'PanayarConnectionRow';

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
  const allComposioServers = useToolStore(composioStoreSelectors.getServers, isEqual);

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
              if (item.kind === 'connection') {
                const server = allComposioServers.find((s) => s.identifier === item.identifier);
                return <PanayarConnectionRow item={item} key={item.id} server={server} />;
              }

              const added = addedRecIds.includes(item.id);
              const kindIcon = item.kind === 'agent' ? BotIcon : ZapIcon;
              const kindLabel = t(`panayar.recommendations.kinds.${item.kind}` as any);
              const actionLabel = added
                ? t('panayar.recommendations.added')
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
                        <span {...stylex.props(styles.recTitle)}>{item.title}</span>
                        <span {...stylex.props(styles.recKindTag)}>{kindLabel}</span>
                      </div>
                      {item.description && (
                        <span {...stylex.props(styles.recSub)}>{item.description}</span>
                      )}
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
