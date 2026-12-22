'use client';

import { Select, Text } from '@lobehub/ui';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { SkeletonBar } from '@/components/Skeleton';
import { Failure, Panel } from '@/features/OrgWorkspace/Controls';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';

import { Chat } from './Chat';
import { Library } from './Library';

export default function OrgAssistants({ orgId, teamId }: { orgId: string; teamId?: string }) {
  const actor = useUserStore(userProfileSelectors.userId);
  const { t, ready } = useTranslation('orgAssistants');
  const [params, setParams] = useSearchParams();
  const selected = params.get('assistantId');
  const options = {
    keepPreviousData: false,
    focusThrottleInterval: 0,
    refreshInterval: 30000,
    shouldRetryOnError: false,
  };
  const library = useClientDataSWR(
    actor ? ['org-assistants', actor, orgId, teamId] : null,
    () => lambdaClient.organization.listOrgAssistantLibrary.query({ orgId, teamId }),
    options,
  );
  const mine = useClientDataSWR(
    actor ? ['org-assigned', actor, orgId] : null,
    () => lambdaClient.organization.listMyAssignedAssistants.query({ orgId }),
    options,
  );
  const refresh = () => Promise.all([library.mutate(), mine.mutate()]);
  if (library.error || mine.error) return <Failure retry={refresh} />;
  if (!ready || !mine.data || library.data === undefined)
    return <SkeletonBar height={64} width={240} />;
  const { assigned, enabled } = mine.data;
  const current = assigned.find((a) => a.id === selected);
  return (
    <>
      <Panel title={t('assigned')}>
        {(!enabled || (selected && !current)) && <Text role="alert">{t('unavailable')}</Text>}
        {!assigned.length && enabled && !selected && <Text type="secondary">{t('none')}</Text>}
        {assigned.length > 0 && (
          <Select
            showSearch
            label={t('search')}
            options={assigned.map((a) => ({ label: a.name, value: a.id }))}
            value={current?.id}
            onChange={(v) => {
              if (typeof v !== 'string') return;
              const next = new URLSearchParams(params);
              next.set('assistantId', v);
              setParams(next);
            }}
          />
        )}
        {current && (
          <Chat
            afterSend={refresh}
            assistant={current}
            key={JSON.stringify([actor, orgId, current.id])}
          />
        )}
      </Panel>
      {library.data && (
        <Library
          key={JSON.stringify([actor, orgId, teamId])}
          library={library.data}
          orgId={orgId}
          refresh={refresh}
        />
      )}
    </>
  );
}
