'use client';

import { getLocalizedBrandingName } from '@lobechat/business-const';
import type { OrgQuotaFailure } from '@lobechat/types';
import { Button, Flexbox } from '@lobehub/ui';
import { lazy, memo, Suspense } from 'react';
import { useTranslation } from 'react-i18next';

import { ProductLogo } from '@/components/Branding/ProductLogo';
import { useAicoBillingChatGate, useAicoBillingSources } from '@/features/AicoBilling';
import { useWorkspaceAwareNavigate } from '@/features/Workspace/useWorkspaceAwareNavigate';

import BaseErrorForm from './BaseErrorForm';
import {
  resolveManagedKeyErrorDescription,
  shouldShowManagedKeyTrialActions,
} from './resolveManagedKeyErrorDescription';

const OrgQuotaAction = lazy(() => import('./OrgQuotaAction'));

interface ManagedKeyErrorProps {
  onNavigate?: () => void;
  quotaFailure?: OrgQuotaFailure;
  /**
   * `funds` — wallet / managed-key provisioning (default).
   * `wrongProvider` — agent is on a BYOK provider (openai/google/…) while Aico
   * is in managed OpenRouter mode.
   */
  reason?: 'funds' | 'wrongProvider';
  /** Aico error code from the failed chat response (e.g. MEMBER_BUDGET_UNFUNDED). */
  serverErrorCode?: string;
}

const ManagedKeyError = memo<ManagedKeyErrorProps>(
  ({ onNavigate, reason = 'funds', serverErrorCode, quotaFailure }) => {
    const { t, i18n } = useTranslation('aico');
    const brandName = getLocalizedBrandingName(i18n.language);
    const navigate = useWorkspaceAwareNavigate();
    const { blockReason, showTrialCta } = useAicoBillingChatGate();
    const { activeSource } = useAicoBillingSources();

    const goWallet = () => {
      navigate('/wallet');
      onNavigate?.();
    };

    if (reason === 'wrongProvider') {
      return (
        <BaseErrorForm
          avatar={<ProductLogo size={40} type={'flat'} />}
          desc={t('errors.managedKey.wrongProviderDescription', { brandName })}
          title={t('errors.managedKey.wrongProviderTitle', { brandName })}
          action={
            <Button type={'primary'} onClick={() => onNavigate?.()}>
              {t('errors.managedKey.wrongProviderAction')}
            </Button>
          }
        />
      );
    }

    const description = resolveManagedKeyErrorDescription({
      activeSource,
      blockReason,
      serverErrorCode,
      showTrialCta,
      t,
    });

    const showTrialActions = shouldShowManagedKeyTrialActions({
      activeSource,
      blockReason,
      serverErrorCode,
      showTrialCta,
    });

    return (
      <BaseErrorForm
        avatar={<ProductLogo size={40} type={'flat'} />}
        desc={description}
        title={t('errors.managedKey.title', { brandName })}
        action={
          <Flexbox horizontal gap={8} wrap="wrap">
            <Button type={'primary'} onClick={goWallet}>
              {t('billing.fundsBlocked.goWallet')}
            </Button>
            {quotaFailure && quotaFailure.code === serverErrorCode && (
              <Suspense fallback={null}>
                <OrgQuotaAction failure={quotaFailure} />
              </Suspense>
            )}
            {!quotaFailure && showTrialActions ? (
              <Button onClick={goWallet}>{t('billing.fundsBlocked.startTrial')}</Button>
            ) : null}
          </Flexbox>
        }
      />
    );
  },
);

ManagedKeyError.displayName = 'ManagedKeyError';

export default ManagedKeyError;
