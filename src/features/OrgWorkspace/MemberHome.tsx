'use client';

import { Block, Button, Flexbox, Icon, Progress, Text } from '@lobehub/ui';
import { Surface } from '@lobehub/ui/dashboard';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { BotIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';

import { SkeletonBar } from '@/components/Skeleton';
import { PiAmount } from '@/features/AicoBilling/PiTokenIcon';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';

import { PersonAvatar } from './Controls';
import { type CreditUnit, formatCredit } from './policy';
import { orgStyles } from './styles';

export default function MemberHome({
  children,
  onRefresh,
  unit,
}: {
  children?: (status: string | null | undefined) => ReactNode;
  onRefresh?: () => Promise<void>;
  unit: CreditUnit;
}) {
  const { orgId } = useParams<{ orgId: string }>();
  const actor = useUserStore(userProfileSelectors.userId);
  const displayName = useUserStore(userProfileSelectors.displayUserName);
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
  const { data: assigned } = useClientDataSWR(
    orgId && actor ? ['org-home-assistants', orgId, actor] : null,
    () => lambdaClient.organization.listMyAssignedAssistants.query({ orgId: orgId! }),
    {
      keepPreviousData: false,
      focusThrottleInterval: 0,
      shouldRetryOnError: false,
    },
  );
  if (!ready) return <SkeletonBar height={64} width={240} />;
  const date = (value: string) =>
    new Date(value).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const status = data?.status;
  const helloName = displayName.trim().split(/\s+/)[0] || displayName;
  return (
    <Flexbox gap={12}>
      <Flexbox horizontal align="center" gap={12}>
        <PersonAvatar name={displayName} size={40} />
        <Flexbox gap={2} style={{ minWidth: 0 }}>
          <Text strong as="h2" className={orgStyles.h2}>
            {t('workspace.hello', { name: helloName })}
          </Text>
          {data?.teamName && (
            <Text className={orgStyles.hint}>{t('org.quotaTeam', { team: data.teamName })}</Text>
          )}
        </Flexbox>
      </Flexbox>
      <Surface
        title={<span className={orgStyles.h2}>{t('org.myQuota')}</span>}
        extra={
          <Button
            loading={isValidating}
            size="small"
            type="text"
            onClick={() => void Promise.all([mutate(), onRefresh?.()]).catch(() => undefined)}
          >
            {t('org.quotaRefresh')}
          </Button>
        }
      >
        <Flexbox aria-busy={isValidating} gap={16}>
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
                    <Progress
                      aria-label={t('org.myQuota')}
                      percent={data.percent}
                      showInfo={false}
                      strokeColor={cssVar.colorInfo}
                      variant="inset"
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
                  {data.analysis?.map((fee) => (
                    <Flexbox
                      horizontal
                      align="center"
                      gap={8}
                      justify="space-between"
                      key={fee.day}
                    >
                      <Text type="secondary">
                        {t('org.analysisFee')} · <bdi>{fee.day}</bdi>
                      </Text>
                      {unit === 'usd' ? (
                        <bdi dir="ltr">
                          {new Intl.NumberFormat(i18n.language, {
                            style: 'currency',
                            currency: 'USD',
                            maximumFractionDigits: 6,
                          }).format(Number(fee.micro) / 1_000_000)}
                        </bdi>
                      ) : (
                        <PiAmount value={fee.pi} />
                      )}
                    </Flexbox>
                  ))}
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
      </Surface>
      {orgId && assigned?.enabled && assigned.assigned.length > 0 && (
        <Surface title={<span className={orgStyles.h2}>{t('workspace.assistants')}</span>}>
          <div className={orgStyles.cardGrid}>
            {assigned.assigned.map((assistant) => (
              <Link
                className={orgStyles.cardLink}
                key={assistant.id}
                to={
                  '/org/' +
                  encodeURIComponent(orgId) +
                  '/assistants?assistantId=' +
                  encodeURIComponent(assistant.id)
                }
              >
                <Block gap={8} padding={14} variant="outlined">
                  <Flexbox horizontal align="center" gap={10}>
                    <span aria-hidden className={orgStyles.iconBox}>
                      <Icon icon={BotIcon} size={18} />
                    </span>
                    <Flexbox gap={2} style={{ minWidth: 0 }}>
                      <Text strong>{assistant.name}</Text>
                      <Text fontSize={12} type="secondary">
                        {assistant.model}
                      </Text>
                    </Flexbox>
                  </Flexbox>
                </Block>
              </Link>
            ))}
          </div>
        </Surface>
      )}
      {data && !error && children?.(status)}
    </Flexbox>
  );
}
