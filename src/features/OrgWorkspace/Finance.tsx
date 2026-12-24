import {
  Badge,
  Button,
  Empty,
  Flexbox,
  Icon,
  Input,
  SearchBar,
  Table,
  Tag,
  Text,
  toast,
} from '@lobehub/ui';
import { Surface } from '@lobehub/ui/dashboard';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import dayjs from 'dayjs';
import { CoinsIcon, ReceiptTextIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { createBudgetSweepModal } from '@/features/OrgAdmin/BudgetSweepModal';
import { OrgRecommendations } from '@/features/OrgReporting';
import { localDay, validRange } from '@/features/OrgReporting/dates';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';

import { Action, DualCredit, Failure, Panel } from './Controls';
import { localDate } from './policy';
import { Requests } from './Requests';
import { useOrgSeen } from './seen';
import { statementCsv, statementRows } from './statement';
import { orgStyles } from './styles';
import type { WorkspaceProps } from './types';
import { useOrgDisplayUnit } from './unit';
import { useWorkspaceTab, WorkspaceTabs } from './WorkspaceTabs';

const Wallet = ({ data, orgName, orgId, refresh }: WorkspaceProps) => {
  const { unit } = useOrgDisplayUnit();
  const { t } = useTranslation('aico');
  return (
    <div className={orgStyles.cardGrid}>
      <Panel title={t('org.walletTitle')}>
        {data.wallet !== null && (
          <DualCredit strong fontSize={28} micro={data.wallet} unit={unit} />
        )}
        <Text fontSize={13} type="secondary">
          {t('org.walletManualHint')}
        </Text>
      </Panel>
      <Panel
        className={orgStyles.dangerCard}
        title={<span className={orgStyles.dangerTitle}>{t('org.sweep.cardTitle')}</span>}
      >
        <Text fontSize={13} type="secondary">
          {t('org.sweep.cardHint')}
        </Text>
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
    </div>
  );
};

const triggerDownload = (content: string, mime: string, filename: string) => {
  const file = new Blob([content], { type: mime });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const Statement = ({ data, orgId }: WorkspaceProps) => {
  const { unit } = useOrgDisplayUnit();
  const { t, i18n } = useTranslation('aico');
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState('');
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
  const text = query.trim().toLowerCase();
  const filtered = rows
    ? rows.filter(
        (row) => !text || `${row.type} ${row.description ?? ''}`.toLowerCase().includes(text),
      )
    : [];

  const exportStatement = async (format: 'csv' | 'json') => {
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
    if (format === 'csv') {
      triggerDownload(
        statementCsv(fresh, unit),
        'text/csv;charset=utf-8',
        `statement-${from}-${to}.csv`,
      );
      return;
    }
    triggerDownload(
      JSON.stringify(statementRows(fresh, unit), null, 2),
      'application/json',
      `statement-${from}-${to}.json`,
    );
  };

  return (
    <Flexbox gap={12}>
      <Flexbox horizontal align="end" gap={12} justify="space-between" wrap="wrap">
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
          <div className={orgStyles.searchField}>
            <SearchBar
              allowClear
              aria-label={t('workspace.search')}
              placeholder={t('workspace.search')}
              value={query}
              onInputChange={setQuery}
            />
          </div>
        </Flexbox>
        {rows && rows.length > 0 && rows.length < 500 && (
          <Flexbox horizontal align="center" gap={8} wrap="wrap">
            <Action action={() => exportStatement('csv')}>{t('workspace.downloadCsv')}</Action>
            <Action action={() => exportStatement('json')}>{t('workspace.download')}</Action>
          </Flexbox>
        )}
      </Flexbox>

      {!valid ? (
        <Text role="alert" type="danger">
          {t('workspace.invalidRange')}
        </Text>
      ) : statement.error ? (
        <Failure retry={statement.mutate} />
      ) : !rows ? (
        <Text type="secondary">{t('org.loading')}</Text>
      ) : (
        <>
          {rows.length === 500 && <Text role="alert">{t('workspace.truncated')}</Text>}
          <Surface
            bleed
            className={orgStyles.surface}
            title={<span className={orgStyles.h2}>{t('org.txTitle')}</span>}
            description={
              <span className={orgStyles.hint}>
                {t('org.txHint')} · {localDay(from, i18n.language)} – {localDay(to, i18n.language)}
              </span>
            }
          >
            <Table
              className={orgStyles.table}
              dataSource={filtered}
              pagination={{ hideOnSinglePage: true, pageSize: 12, showSizeChanger: false }}
              rowKey="id"
              scroll={{ x: 680 }}
              size="small"
              columns={[
                {
                  key: 'date',
                  title: t('wallet.columns.date'),
                  width: 160,
                  render: (_, row) => (
                    <Text fontSize={12} type="secondary">
                      {localDate(row.createdAt, i18n.language)}
                    </Text>
                  ),
                },
                {
                  key: 'type',
                  title: t('wallet.columns.type'),
                  width: 140,
                  render: (_, row) => {
                    const positive =
                      !row.walletChangeMicroUsd.startsWith('-') && row.walletChangeMicroUsd !== '0';
                    return (
                      <Tag color={positive ? 'green' : undefined} size="small">
                        {row.type}
                      </Tag>
                    );
                  },
                },
                {
                  key: 'description',
                  title: t('org.txDescription'),
                  render: (_, row) => (
                    <Text dir="auto" type={row.description ? undefined : 'secondary'}>
                      {row.description || '—'}
                    </Text>
                  ),
                },
                {
                  align: 'end',
                  key: 'amount',
                  title: t('org.columns.value'),
                  width: 160,
                  render: (_, row) => (
                    <DualCredit strong micro={row.walletChangeMicroUsd} unit={unit} />
                  ),
                },
              ]}
              locale={{
                emptyText: (
                  <Empty
                    icon={ReceiptTextIcon}
                    title={query ? t('workspace.noMatches') : t('org.txEmpty')}
                  />
                ),
              }}
            />
          </Surface>
        </>
      )}
    </Flexbox>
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
      <div className={orgStyles.rateBar}>
        <Icon color={cssVar.colorWarning} icon={CoinsIcon} size={14} style={{ flex: 'none' }} />
        <span className={orgStyles.hint}>{t('workspace.rateNote')}</span>
      </div>
      {active === 'requests' && <Requests {...props} teamId={teamId} />}
      {active === 'wallet' && <Wallet {...props} />}
      {active === 'recommendations' && <OrgRecommendations orgId={orgId} teamId={teamId} />}
      {active === 'statement' && <Statement {...props} />}
    </>
  );
};
