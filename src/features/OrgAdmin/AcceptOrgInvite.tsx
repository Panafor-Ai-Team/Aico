'use client';

import { walletTokensFromMicroUsd } from '@lobechat/business-const';
import { Button, Flexbox, Text, toast } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';

import { toastAicoError } from '@/business/client/resolveAicoErrorMessage';
import { PiAmount } from '@/features/AicoBilling/PiTokenIcon';
import { localDate } from '@/features/OrgWorkspace/policy';
import { refreshMembership } from '@/features/OrgWorkspace/refreshMembership';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';

const styles = stylex.create({
  card: {
    maxWidth: 480,
    marginBlock: 48,
    marginInline: 'auto',
    padding: 24,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadiusLG,
    backgroundColor: cssVar.colorBgContainer,
  },
});

export const AcceptOrgInvite = () => {
  const { t, i18n } = useTranslation('aico');
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [accepting, setAccepting] = useState(false);

  const { data, error, isLoading } = useClientDataSWR(
    token ? ['aico-invite-preview', token] : null,
    () => lambdaClient.organization.getInvitePreview.query({ token }),
  );

  const handleAccept = async () => {
    setAccepting(true);
    try {
      const result = await lambdaClient.organization.acceptInvite.mutate({ token });
      if (result.funding === 'unfunded') toast.warning(t('workspace.joinUnfunded'));
      else
        toast.success(t(result.funding === 'funded' ? 'workspace.joinFunded' : 'invite.accepted'));
      await refreshMembership(result.orgId);
      navigate(`/org/${encodeURIComponent(result.orgId)}/members`);
    } catch (err) {
      toastAicoError(err, t, 'invite.failed');
    } finally {
      setAccepting(false);
    }
  };

  const period = (['daily', 'weekly', 'monthly'] as const).find(
    (key) => key === data?.promisedPeriod,
  );
  return (
    <Flexbox {...stylex.props(styles.card)} gap={16}>
      <Text strong as="h1" style={{ fontSize: 20, margin: 0 }}>
        {t('invite.title')}
      </Text>
      {isLoading && <Text type="secondary">{t('invite.loading')}</Text>}
      {error && <Text type="danger">{t('invite.invalid')}</Text>}
      {data && !error && (
        <>
          <Text>
            {t('invite.description', {
              org: data.orgName,
              role: t(data.role === 'admin' ? 'org.role.admin' : 'org.role.member'),
            })}
          </Text>
          {data.teamName && <Text>{t('org.quotaTeam', { team: data.teamName })}</Text>}
          {data.assistantCount > 0 && (
            <Text>{t('workspace.invitedAssistants', { count: data.assistantCount })}</Text>
          )}
          {!!data.promisedAmountMicroUsd && (
            <>
              <Flexbox horizontal align="center" gap={8}>
                <PiAmount value={walletTokensFromMicroUsd(data.promisedAmountMicroUsd)} />
                {period && <Text>{t(`org.period.${period}`)}</Text>}
              </Flexbox>
              <Text type="secondary">{t('workspace.promiseHint')}</Text>
            </>
          )}
          <Text type="secondary">
            {t('invite.expires', { date: localDate(data.expiresAt, i18n.language) })}
          </Text>
          {data.fundingPaused && <Text role="status">{t('workspace.paused')}</Text>}
          <Button
            disabled={data.status !== 'pending' || data.fundingPaused}
            loading={accepting}
            type="primary"
            onClick={() => void handleAccept()}
          >
            {t('invite.accept')}
          </Button>
        </>
      )}
    </Flexbox>
  );
};

export default AcceptOrgInvite;
