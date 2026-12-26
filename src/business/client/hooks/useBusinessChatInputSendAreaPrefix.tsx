'use client';

import { Alert, Button, Flexbox } from '@lobehub/ui';
import type { ReactNode } from 'react';
import { createElement, memo } from 'react';
import { useTranslation } from 'react-i18next';

import { BillingSourceSwitcher, useAicoBillingChatGate } from '@/features/AicoBilling';
import { useWorkspaceAwareNavigate } from '@/features/Workspace/useWorkspaceAwareNavigate';

const FundsBlockedAlert = memo<{ agentId?: string }>(({ agentId }) => {
  const { t } = useTranslation('aico');
  const navigate = useWorkspaceAwareNavigate();
  const { blocked, blockReason, loadFailed, retry, showTrialCta } = useAicoBillingChatGate(agentId);

  if (loadFailed)
    return (
      <Flexbox paddingBlock={'0 6px'} paddingInline={12}>
        <Alert
          showIcon
          closable={false}
          title={t('billing.loadFailed')}
          type="warning"
          action={
            <Button size="small" onClick={retry}>
              {t('billing.retry')}
            </Button>
          }
        />
      </Flexbox>
    );

  if (!blocked || !blockReason) return null;

  const message =
    blockReason === 'PERSONAL_FUNDS_UNAVAILABLE' && showTrialCta
      ? t('billing.fundsBlocked.descWithTrial')
      : t(`errors.${blockReason}`);

  return (
    <Flexbox paddingBlock={'0 6px'} paddingInline={12}>
      <Alert
        showIcon
        closable={false}
        description={message}
        title={t('billing.fundsBlocked.title')}
        type="warning"
        action={
          <Flexbox horizontal gap={8} wrap="wrap">
            <Button size="small" type="primary" onClick={() => navigate('/wallet')}>
              {t('billing.fundsBlocked.goWallet')}
            </Button>
            {showTrialCta ? (
              <Button size="small" onClick={() => navigate('/wallet')}>
                {t('billing.fundsBlocked.startTrial')}
              </Button>
            ) : null}
          </Flexbox>
        }
      />
    </Flexbox>
  );
});

FundsBlockedAlert.displayName = 'FundsBlockedAlert';

export const useBusinessChatInputCostEstimateAlert = (): ReactNode => null;

export const useBusinessChatInputAlerts = (agentId?: string): ReactNode =>
  createElement(FundsBlockedAlert, { agentId });

export const useBusinessChatInputSendDisabled = (agentId?: string): boolean => {
  const { blocked } = useAicoBillingChatGate(agentId);
  return blocked;
};

/**
 * Why Send is held while wallets load, or undefined. Lets the Send button say
 * "preparing wallet" instead of looking broken.
 */
export const useBusinessChatInputSendLoadingHint = (): string | undefined => {
  const { t } = useTranslation('aico');
  const { loading } = useAicoBillingChatGate();
  return loading ? t('billing.preparingWallet') : undefined;
};

export const getBusinessChatInputSendAreaPrefix = (sendAreaPrefix?: ReactNode): ReactNode => {
  const switcher = createElement(BillingSourceSwitcher);
  if (!sendAreaPrefix) return switcher;

  return createElement(
    Flexbox,
    { align: 'center', gap: 6, horizontal: true },
    switcher,
    sendAreaPrefix,
  );
};

export const useBusinessChatInputSendAreaPrefix = getBusinessChatInputSendAreaPrefix;

/**
 * Image / video generation inputs reuse the chat wallet switcher so users can pick
 * which wallet (personal or team) funds a generation, just like in chat.
 */
export const getBusinessGenerationSendAreaPrefix = getBusinessChatInputSendAreaPrefix;
