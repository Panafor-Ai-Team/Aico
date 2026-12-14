'use client';

import { BRANDING_EMAIL } from '@lobechat/business-const';
import { productLink } from '@lobechat/const/url';
import { Button, cssVar, FluentEmoji, Result, Text } from '@lobehub/ui';
import { CircleAlertIcon, FolderOpenIcon } from 'lucide-react';
import { memo } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { useWorkspaceAwareNavigate } from '@/features/Workspace/useWorkspaceAwareNavigate';

interface StatusPageProps {
  status: 'unpublished' | 'archived' | 'deprecated';
}

const StatusPage = memo<StatusPageProps>(({ status }) => {
  const navigate = useWorkspaceAwareNavigate();
  const { t } = useTranslation('discover');

  const handleBackToMarket = () => {
    navigate('/marketplace/agent');
  };

  const support = BRANDING_EMAIL.support;
  const contact = support && productLink(`mailto:${support}`);
  // Under review status
  if (status === 'unpublished') {
    return (
      <div
        style={{
          alignItems: 'center',
          display: 'flex',
          flex: 1,
          justifyContent: 'center',
          minHeight: '60vh',
          padding: '20px',
        }}
      >
        <Result
          icon={<FluentEmoji emoji={'⌛'} size={96} type={'anim'} />}
          extra={
            <Button size={'large'} variant="primary" onClick={handleBackToMarket}>
              {t('assistants.status.backToMarket')}
            </Button>
          }
          subTitle={
            <Text fontSize={16} type={'secondary'}>
              {contact ? (
                <Trans
                  components={{ email: <a href={contact}>{support}</a> }}
                  i18nKey="assistants.status.unpublished.subtitle"
                  ns="discover"
                  values={{ supportEmail: support }}
                />
              ) : (
                t('assistants.status.unpublished.message')
              )}
            </Text>
          }
          title={
            <Text fontSize={28} weight={'bold'}>
              {t('assistants.status.unpublished.title')}
            </Text>
          }
        />
      </div>
    );
  }

  // Archived/rejected status
  const isArchived = status === 'archived';
  const statusKey = isArchived ? 'archived' : 'deprecated';
  const statusIcon = isArchived ? (
    <FolderOpenIcon color={cssVar.colorTextDescription} />
  ) : (
    <CircleAlertIcon color={cssVar.colorError} />
  );

  return (
    <div
      style={{
        alignItems: 'center',
        display: 'flex',
        flex: 1,
        justifyContent: 'center',
        minHeight: '60vh',
        padding: '20px',
      }}
    >
      <Result
        icon={statusIcon}
        title={t(`assistants.status.${statusKey}.title`)}
        extra={
          <Button variant="primary" onClick={handleBackToMarket}>
            {t('assistants.status.backToMarket')}
          </Button>
        }
        subTitle={
          <div style={{ color: cssVar.colorTextSecondary, lineHeight: 1.6 }}>
            <p>{t(`assistants.status.${statusKey}.subtitle`)}</p>
            <ul style={{ margin: '16px 0', paddingLeft: '20px', textAlign: 'left' }}>
              <li>{t(`assistants.status.${statusKey}.reasons.owner`)}</li>
              <li>{t(`assistants.status.${statusKey}.reasons.official`)}</li>
            </ul>
            {contact && (
              <p>
                <Trans
                  components={{ email: <a href={contact}>{support}</a> }}
                  i18nKey="assistants.status.support"
                  ns="discover"
                  values={{ supportEmail: support }}
                />
              </p>
            )}
          </div>
        }
      />
    </div>
  );
});

export default StatusPage;
