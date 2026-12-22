import { Button, Flexbox, Text } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SkeletonBar } from '@/components/Skeleton';
import { Action, AmountInput, Failure } from '@/features/OrgWorkspace/Controls';
import { parseAmount } from '@/features/OrgWorkspace/policy';
import { orgReportingService as service, type Schedule } from '@/services/orgReporting';

import { useFetchReport } from './useFetchReport';

const ScheduleForm = ({
  schedule,
  orgId,
  refresh,
}: {
  schedule: Schedule;
  orgId: string;
  refresh: () => Promise<unknown>;
}) => {
  const { t } = useTranslation('orgReporting');
  const [cadence, setCadence] = useState(schedule.cadence);
  const [balance, setBalance] = useState(
    schedule.threshold === null ? '' : String(schedule.threshold / 1_000_000),
  );
  const threshold = balance ? parseAmount(balance) : null;
  return (
    <Flexbox gap={12}>
      <Text type="secondary">{t('notice.hint')}</Text>
      <Flexbox horizontal gap={8} wrap="wrap">
        {(['off', 'weekly', 'monthly'] as const).map((value) => (
          <Button
            aria-pressed={cadence === value}
            key={value}
            type={cadence === value ? 'default' : 'text'}
            onClick={() => setCadence(value)}
          >
            {t(`notice.${value}`)}
          </Button>
        ))}
      </Flexbox>
      <AmountInput label={t('notice.balance')} value={balance} onChange={setBalance} />
      <Action
        action={() => service.saveSchedule({ orgId, cadence, threshold: threshold ?? null })}
        disabled={threshold === undefined || threshold === 0}
        refresh={refresh}
        success={t('notice.saved')}
      >
        {t('notice.save')}
      </Action>
    </Flexbox>
  );
};

export const ReportPreferences = ({ orgId }: { orgId: string }) => {
  const { t } = useTranslation('orgReporting');
  const { data, error, revalidate } = useFetchReport('schedule', service.schedule, { orgId });
  return (
    <details>
      <summary>{t('notice.title')}</summary>
      {error ? (
        <Failure retry={revalidate} />
      ) : data ? (
        <ScheduleForm key={orgId} orgId={orgId} refresh={revalidate} schedule={data} />
      ) : (
        <SkeletonBar height={48} width={200} />
      )}
    </details>
  );
};
