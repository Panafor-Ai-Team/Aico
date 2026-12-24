import { Alert, Badge, Button, Flexbox, Input, Text, toast } from '@lobehub/ui';
import dayjs from 'dayjs';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { PiTokenIcon } from '@/features/AicoBilling/PiTokenIcon';
import { createBudgetSweepModal } from '@/features/OrgAdmin/BudgetSweepModal';
import { OrgRecommendations } from '@/features/OrgReporting';
import { localDay, validRange } from '@/features/OrgReporting/dates';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';

import { Action, Directory, DualCredit, Failure, Panel } from './Controls';
import { formatCredit, localDate } from './policy';
import { Requests } from './Requests';
import { useOrgSeen } from './seen';
import { statementRows } from './statement';
import { orgStyles } from './styles';
import type { WorkspaceProps } from './types';
import { useOrgDisplayUnit } from './unit';
import { useWorkspaceTab, WorkspaceTabs } from './WorkspaceTabs';

const Wallet = ({ data, orgName, orgId, refresh }: WorkspaceProps) => {
  const { unit } = useOrgDisplayUnit();
  const { t } = useTranslation('aico');
  return (
    <>
      <Panel title={t('org.walletTitle')}>
        {data.wallet !== null && (
          <DualCredit strong fontSize={24} micro={data.wallet} unit={unit} />
        )}
        <Text type="secondary">{t('org.walletManualHint')}</Text>
      </Panel>
      <Panel title={t('org.sweep.cardTitle')}>
        <Text>{t('org.sweep.cardHint')}</Text>
        <Flexbox horizontal>
          <Button
            danger
            onClick={() =>
              createBudgetSweepModal({
                unit,
                executeSweep: (idempotencyKey) =>
                  lambdaClient.organization.sweepAllMemberBudgets.mutate({
                    orgId,
                    confirm: true,
                    idempotencyKey,
                  }),
                loadPreview: () =>
                  lambdaClient.organization.previewMemberBudgetSweep.query({ orgId }),
                onCompleted: () => void refresh().catch(() => undefined),
                orgName,
              })
            }
          >
            {t('org.sweep.open')}
          </Button>
        </Flexbox>
      </Panel>
    </>
  );
};

const Statement = ({ data, orgId }: WorkspaceProps) => {
  const { unit } = useOrgDisplayUnit();
  const { t, i18n } = useTranslation('aico');
  const [params, setParams] = useSearchParams();
  const from = params.get('from') || dayjs().subtract(29, 'day').format('YYYY-MM-DD');
  const to = params.get('to') || dayjs().format('YYYY-MM-DD');
  const update = (name: 'from' | 'to', value: string) => {
    if (!value) return;
    const next = new URLSearchParams(params);
    next.set(name, value);
    setParams(next);
  };
  const valid = validRange(from, to);
  const statement = useClientDataSWR(
    valid ? ['org-statement', orgId, data.id, data.generation, from, to] : null,
    () => lambdaClient.organization.getTransactionHistory.query({ orgId, from, to, limit: 500 }),
    { keepPreviousData: false, shouldRetryOnError: false },
  );
  const rows = statement.data;
  return (
    <Panel title={t('org.txTitle')}>
      <Text>{t('org.txHint')}</Text>
      <Flexbox horizontal align="end" gap={12} wrap="wrap">
        <div className={orgStyles.dateField}>
          <Input
            className={orgStyles.ltrInput}
            dir="ltr"
            label={t('workspace.from')}
            type="date"
            value={from}
            onChange={(event) => update('from', event.target.value)}
          />
        </div>
        <div className={orgStyles.dateField}>
          <Input
            className={orgStyles.ltrInput}
            dir="ltr"
            label={t('workspace.to')}
            type="date"
            value={to}
            onChange={(event) => update('to', event.target.value)}
          />
        </div>
      </Flexbox>
      {valid && (
        <Text type="secondary">
          {localDay(from, i18n.language)} – {localDay(to, i18n.language)}
        </Text>
      )}
      {!valid ? (
        <Text role="alert">{t('workspace.invalidRange')}</Text>
      ) : statement.error ? (
        <Failure retry={statement.mutate} />
      ) : !rows ? (
        <Text>{t('org.loading')}</Text>
      ) : (
        <>
          {rows.length === 500 && <Text role="alert">{t('workspace.truncated')}</Text>}
          {rows.length > 0 && rows.length < 500 && (
            <Flexbox horizontal>
              <Action
                action={async () => {
                  // A cached statement may outlive a manager assignment.
                  const fresh = await lambdaClient.organization.getTransactionHistory.query({
                    orgId,
                    from,
                    to,
                    limit: 500,
                  });
                  if (fresh.length >= 500) {
                    toast.warning(t('workspace.truncated'));
                    return;
                  }
                  const file = new Blob([JSON.stringify(statementRows(fresh, unit), null, 2)], {
                    type: 'application/json',
                  });
                  const url = URL.createObjectURL(file);
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = 'statement-' + from + '-' + to + '.json';
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                {t('workspace.download')}
              </Action>
            </Flexbox>
          )}
          <Directory
            empty={t('org.txEmpty')}
            rows={rows}
            search={(row) => [row.type, row.description].join(' ')}
            render={(row) => (
              <Flexbox gap={4}>
                <Flexbox horizontal gap={12} justify="space-between" wrap="wrap">
                  <Text>
                    {row.type} · {localDate(row.createdAt, i18n.language)}
                  </Text>
                  <Text strong>{formatCredit(row.walletChangeMicroUsd, i18n.language, unit)}</Text>
                </Flexbox>
                {row.description && <Text type="secondary">{row.description}</Text>}
              </Flexbox>
            )}
          />
        </>
      )}
    </Panel>
  );
};

export const Finance = ({ teamId, ...props }: WorkspaceProps & { teamId?: string }) => {
  const { data, orgId } = props;
  const { t } = useTranslation('aico');
  const { markRequestsSeen, unseenRequestCount } = useOrgSeen();
  const [tab, setTab] = useWorkspaceTab('financeTab', 'requests');
  const requestsLabel =
    unseenRequestCount > 0 ? (
      <Flexbox horizontal align="center" gap={6}>
        <span>{t('workspace.requests')}</span>
        <Badge count={unseenRequestCount} size="small" />
      </Flexbox>
    ) : (
      t('workspace.requests')
    );
  const items = [
    ...(data.manager ? [{ key: 'wallet', label: t('org.tabs.wallet') }] : []),
    { key: 'requests', label: requestsLabel },
    ...(data.reportingEnabled
      ? [{ key: 'recommendations', label: t('workspace.recommendations') }]
      : []),
    ...(data.manager ? [{ key: 'statement', label: t('org.txTitle') }] : []),
  ];
  const active = items.some((row) => row.key === tab) ? tab : 'requests';
  useEffect(() => {
    if (active === 'requests' && unseenRequestCount > 0) markRequestsSeen();
  }, [active, markRequestsSeen, unseenRequestCount]);
  return (
    <>
      <WorkspaceTabs activeKey={active} items={items} onChange={setTab} />
      <Alert
        icon={<PiTokenIcon size={16} />}
        title={t('workspace.rateNote')}
        type="info"
        variant="outlined"
      />
      {active === 'requests' && <Requests {...props} teamId={teamId} />}
      {active === 'wallet' && <Wallet {...props} />}
      {active === 'recommendations' && <OrgRecommendations orgId={orgId} teamId={teamId} />}
      {active === 'statement' && <Statement {...props} />}
    </>
  );
};
