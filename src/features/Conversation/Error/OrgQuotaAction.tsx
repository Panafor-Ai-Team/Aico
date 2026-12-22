import type { OrgQuotaFailure } from '@lobechat/types';
import { Button, createModal, Text } from '@lobehub/ui';
import { useTranslation } from 'react-i18next';

import { SkeletonBar } from '@/components/Skeleton';
import { openRequest } from '@/features/OrgWorkspace/policy';
import { QuotaRequestPanel } from '@/features/OrgWorkspace/Requests';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';

import { resolveOrgQuotaAction } from './resolveOrgQuotaAction';

const labels = {
  view_pending: 'quotaPending',
  request_initial: 'quotaInitial',
  request_increase: 'quotaIncrease',
} as const;

async function load(failure: OrgQuotaFailure) {
  const verified = await lambdaClient.organization.resolveQuotaFailure.mutate(failure);
  if (!verified) return null;
  const { orgId } = verified;
  const data = await lambdaClient.organization.workspace.query({ orgId });
  if (!data?.fundingEnabled) return null;
  const own = data.members.find((m) => m.id === data.id);
  if (!own || !own.teamId || own.period === 'total') return null;
  const action = resolveOrgQuotaAction(failure, verified, {
    memberId: own.id,
    generation: own.generation,
    orgId,
    amount: own.amount,
    held: own.held,
    spent: own.spent,
    pending: data.requests.some((r) => r.orgMemberId === own.id && openRequest(r)),
  });
  return action === 'none' ? null : { action, data, orgId, status: verified.status };
}

export default function OrgQuotaAction({
  dialog = false,
  failure,
}: {
  dialog?: boolean;
  failure: OrgQuotaFailure;
}) {
  const actor = useUserStore(userProfileSelectors.userId);
  const { t, ready } = useTranslation('orgAssistants');
  const { data, error, isLoading, isValidating, mutate } = useClientDataSWR(
    actor ? ['org-quota-check', actor, failure.nonce] : null,
    () => load(failure),
    {
      keepPreviousData: false,
      focusThrottleInterval: 0,
      revalidateOnMount: true,
      refreshInterval: dialog ? 15000 : 0,
      shouldRetryOnError: false,
    },
  );
  if (!ready || isLoading) return dialog ? <SkeletonBar height={48} width={240} /> : null;
  if (error || !data || !actor)
    return dialog ? <Text role="alert">{t('quotaUnavailable')}</Text> : null;
  if (dialog)
    return (
      <QuotaRequestPanel
        data={data.data}
        orgId={data.orgId}
        status={data.status}
        refresh={async () => {
          await mutate();
        }}
      />
    );
  if (isValidating) return null;
  const title = t(labels[data.action]);
  return (
    <Button
      onClick={() =>
        createModal({
          title,
          width: 'min(92vw,560px)',
          footer: null,
          content: <OrgQuotaAction dialog failure={failure} />,
        })
      }
    >
      {title}
    </Button>
  );
}
