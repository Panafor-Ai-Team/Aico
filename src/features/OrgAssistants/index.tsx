'use client';

import { Button, Icon, Select, Text } from '@lobehub/ui';
import { ArrowLeftIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { SkeletonBar } from '@/components/Skeleton';
import { Failure, Panel } from '@/features/OrgWorkspace/Controls';
import { orgStyles } from '@/features/OrgWorkspace/styles';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';

import { AssistantsPage } from './AssistantsPage';
import { Chat } from './Chat';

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
  const current = assigned.find((assistant) => assistant.id === selected);
  const setSelected = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('assistantId', id);
    setParams(next);
  };
  const clearSelected = () => {
    const next = new URLSearchParams(params);
    next.delete('assistantId');
    setParams(next);
  };
  const chatPanel = (
    <Panel
      title={t('assigned')}
      extra={
        selected ? (
          <Button
            icon={<Icon className={orgStyles.rtlIcon} icon={ArrowLeftIcon} size={14} />}
            size="small"
            onClick={clearSelected}
          >
            {t('back')}
          </Button>
        ) : undefined
      }
    >
      {(!enabled || (selected && !current)) && <Text role="alert">{t('unavailable')}</Text>}
      {!assigned.length && enabled && !selected && <Text type="secondary">{t('none')}</Text>}
      {assigned.length > 0 && (
        <div className={orgStyles.mediumField}>
          <Select
            showSearch
            label={t('assigned')}
            value={current?.id}
            options={assigned.map((assistant) => ({
              label: assistant.name,
              value: assistant.id,
            }))}
            onChange={(value) => {
              if (typeof value === 'string') setSelected(value);
            }}
          />
        </div>
      )}
      {current && (
        <Chat
          afterSend={refresh}
          assistant={current}
          key={JSON.stringify([actor, orgId, current.id])}
        />
      )}
    </Panel>
  );

  if (!library.data || selected) return chatPanel;
  return (
    <Panel title={t('library')}>
      <AssistantsPage
        assignedIds={assigned.map((assistant) => assistant.id)}
        library={library.data}
        orgId={orgId}
        refresh={refresh}
        onChat={(assistant) => setSelected(assistant.id)}
      />
    </Panel>
  );
}
