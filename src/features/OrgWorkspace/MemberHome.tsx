'use client';

import { Block, Button, Flexbox, Text } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { SkeletonBar } from '@/components/Skeleton';
import { PiAmount } from '@/features/AicoBilling/PiTokenIcon';
import { aicoPanelStyles, useAicoPanelContainerProps } from '@/features/AicoPanels';
import SettingContainer from '@/features/Setting/SettingContainer';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';

import { type CreditUnit, formatCredit } from './policy';

const styles = stylex.create({ meter: { width: '100%', height: 12 } });

export default function MemberHome({
  children,
  onRefresh,
  unit,
}: {
  children?: (status: string | null | undefined) => ReactNode;
  onRefresh?: () => Promise<void>;
  unit: CreditUnit;
}) {
  const container = useAicoPanelContainerProps(720);
  const { orgId } = useParams<{ orgId: string }>();
  const actor = useUserStore(userProfileSelectors.userId);
  const { t, i18n, ready } = useTranslation('aico');
  const { data, error, isLoading, isValidating, mutate } = useClientDataSWR(
    orgId && actor ? ['org-self-quota', orgId, actor] : null,
    () => lambdaClient.organization.getMyQuota.query({ orgId: orgId! }),
    {
      keepPreviousData: false,
      refreshInterval: 60000,
      revalidateOnFocus: true,
      focusThrottleInterval: 0,
      shouldRetryOnError: false,
    },
  );
  if (!ready)
    return (
      <SettingContainer {...container}>
        <SkeletonBar height={64} width={240} />
      </SettingContainer>
    );
  const date = (value: string) =>
    new Date(value).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const status = data?.status;
  return (
    <SettingContainer {...container}>
      <Flexbox className={aicoPanelStyles.page} gap={16}>
        <Block className={aicoPanelStyles.section} variant="outlined">
          <Flexbox aria-busy={isValidating} gap={16}>
            <Flexbox horizontal align="center" gap={8} justify="space-between" wrap="wrap">
              <Text strong fontSize={20}>
                {t('org.myQuota')}
              </Text>
              <Button
                loading={isValidating}
                onClick={() => void Promise.all([mutate(), onRefresh?.()]).catch(() => undefined)}
              >
                {t('org.quotaRefresh')}
              </Button>
            </Flexbox>
            {error || !orgId ? (
              <Text role="alert">{t('org.quotaFailed')}</Text>
            ) : isLoading || !data ? (
              <Text role="status">{t('org.loading')}</Text>
            ) : (
              <>
                <Flexbox gap={4}>
                  <Text strong>{data.orgName}</Text>
                  {data.teamName && (
                    <Text type="secondary">{t('org.quotaTeam', { team: data.teamName })}</Text>
                  )}
                </Flexbox>
                {!status ? (
                  <Text>{t('org.quotaMissing')}</Text>
                ) : (
                  <>
                    <Flexbox gap={8}>
                      <Text strong>
                        {t('org.quotaRemaining', {
                          percent: (data.percent / 100).toLocaleString(i18n.language, {
                            style: 'percent',
                            maximumFractionDigits: 2,
                          }),
                        })}
                      </Text>
                      <progress
                        aria-label={t('org.myQuota')}
                        {...stylex.props(styles.meter)}
                        max={100}
                        value={data.percent}
                      />
                      {unit === 'usd' ? (
                        <bdi dir="ltr">
                          {data.estimated && '≈ '}
                          {formatCredit(data.remainingMicroUsd, i18n.language, unit)}
                        </bdi>
                      ) : (
                        <PiAmount estimated={data.estimated} value={data.remainingPi} />
                      )}
                    </Flexbox>
                    {status !== 'active' && (
                      <Text>
                        {status === 'renewal_pending'
                          ? t('org.renewalStatus.renewal_pending')
                          : status === 'renewal_failed'
                            ? t('org.renewalStatus.renewal_failed')
                            : status === 'settled'
                              ? t('org.renewalStatus.settled')
                              : t('org.renewalStatus.disabled')}
                      </Text>
                    )}
                    {data.renewal && (
                      <Text>{t('org.quotaRenewal', { time: date(data.renewal) })}</Text>
                    )}
                    {data.updatedAt && (
                      <Text type="secondary">
                        {t('org.quotaUpdated', { time: date(data.updatedAt) })}
                      </Text>
                    )}
                  </>
                )}
              </>
            )}
          </Flexbox>
        </Block>
        {data && !error && children?.(status)}
      </Flexbox>
    </SettingContainer>
  );
}
