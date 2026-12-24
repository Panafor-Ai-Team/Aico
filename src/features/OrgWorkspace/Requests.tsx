import {
  Block,
  Empty,
  Flexbox,
  Icon,
  SearchBar,
  Segmented,
  Select,
  Switch,
  Table,
  Tag,
  Text,
  TextArea,
} from '@lobehub/ui';
import { Surface } from '@lobehub/ui/dashboard';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { InboxIcon, ShieldCheckIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';

import { lambdaClient } from '@/libs/trpc/client';

import {
  Action,
  AmountInput,
  BudgetBar,
  creditSummary,
  DualCredit,
  Panel,
  PeriodInput,
  Person,
} from './Controls';
import {
  amountInput,
  canReviewQuota,
  canSelfApprove,
  type CreditUnit,
  formatCredit,
  localDate,
  openRequest,
  parseAmount,
  requestMode,
  workspacePath,
} from './policy';
import { orgStyles } from './styles';
import type { Period, QuotaRequest, WorkspaceProps } from './types';
import { useOrgDisplayUnit } from './unit';

const statuses = ['pending', 'approved', 'rejected', 'cancelled', 'expired', 'escalated'] as const;

const statusColor = (status: string) => {
  if (status === 'approved') return 'green';
  if (status === 'rejected') return 'red';
  if (status === 'pending' || status === 'escalated') return 'gold';
  return undefined;
};

const RequestSize = ({ request, unit }: { request: QuotaRequest; unit: CreditUnit }) => {
  const { t, i18n } = useTranslation('aico');
  const amount = request.approved ?? request.requested;
  return (
    <Flexbox horizontal align="baseline" gap={8} wrap="wrap">
      <Text strong fontSize={14}>
        {request.kind === 'initial'
          ? t('workspace.initial')
          : t('workspace.increase', {
              rate: request.rate?.toLocaleString(i18n.language) ?? '',
            })}
      </Text>
      {amount !== null && (
        <Text fontSize={13} type="secondary">
          {creditSummary(amount, i18n.language, unit, 13)}
        </Text>
      )}
    </Flexbox>
  );
};

const RequestSummary = ({ request, unit }: { request: QuotaRequest; unit: CreditUnit }) => {
  const { t, i18n } = useTranslation('aico');
  const status = statuses.find((key) => key === request.status);
  return (
    <Flexbox gap={6}>
      <Flexbox horizontal align="center" gap={8} wrap="wrap">
        <RequestSize request={request} unit={unit} />
        {status && (
          <Tag color={statusColor(status)} size="small">
            {t(`workspace.status.${status}`)}
          </Tag>
        )}
      </Flexbox>
      {openRequest(request) && (
        <Text fontSize={12} type="secondary">
          {t('invite.expires', { date: localDate(request.expiresAt, i18n.language) })}
        </Text>
      )}
      {request.reason && (
        <p className={orgStyles.quote} dir="auto">
          «{request.reason}»
        </p>
      )}
      {request.decisionReason && (
        <Text dir="auto" fontSize={12} type="secondary">
          {request.decisionReason}
        </Text>
      )}
    </Flexbox>
  );
};

type RequestProps = Pick<WorkspaceProps, 'data' | 'orgId' | 'refresh'> & {
  status: string | null | undefined;
};

export const QuotaRequestPanel = ({ data, orgId, refresh, status }: RequestProps) => {
  const { unit } = useOrgDisplayUnit();
  const { t, i18n } = useTranslation('aico');
  const [rate, setRate] = useState<25 | 50 | 100>(25);
  const [reason, setReason] = useState('');
  const own = data.members.find((row) => row.id === data.id);
  const history = data.requests.filter((row) => row.orgMemberId === data.id);
  const pending = history.find((row) => openRequest(row));
  const past = history.filter((row) => row !== pending);
  const mode = requestMode(own, status);
  const initial = mode === 'initial';
  return (
    <Panel title={t('workspace.requests')}>
      {pending ? (
        <Block gap={12} padding={14} variant="outlined">
          <RequestSummary request={pending} unit={unit} />
          <Action
            confirmation={t('workspace.withdrawHint')}
            disabled={!data.fundingEnabled}
            refresh={refresh}
            action={() =>
              lambdaClient.organization.decideQuota.mutate({
                orgId,
                requestId: pending.id,
                decision: 'cancel',
              })
            }
          >
            {t('workspace.withdraw')}
          </Action>
        </Block>
      ) : !data.fundingEnabled ? (
        <Text>{t('workspace.paused')}</Text>
      ) : mode === 'review' ? (
        <Text>{t('workspace.review')}</Text>
      ) : (
        <div className={orgStyles.form}>
          {!initial && (
            <div className={orgStyles.compactField}>
              <Select
                label={t('workspace.step')}
                value={rate}
                options={[25, 50, 100].map((value) => ({
                  label: (value / 100).toLocaleString(i18n.language, { style: 'percent' }),
                  value,
                }))}
                onChange={setRate}
              />
            </div>
          )}
          <TextArea
            autoSize={{ maxRows: 5, minRows: 2 }}
            label={t('workspace.reason')}
            maxLength={500}
            placeholder={t('workspace.reason')}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <Action
            primary
            refresh={refresh}
            action={() =>
              lambdaClient.organization.requestQuota.mutate({
                orgId,
                rate: initial ? undefined : rate,
                reason: reason.trim() || undefined,
              })
            }
            onSaved={() => setReason('')}
          >
            {initial ? t('workspace.initial') : t('workspace.requestMore')}
          </Action>
        </div>
      )}
      {past.length > 0 && (
        <div className={orgStyles.dividedList}>
          {past.map((request) => (
            <div className={orgStyles.dividedRow} key={request.id}>
              <RequestSummary request={request} unit={unit} />
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
};

export const PersonalRequests = (props: RequestProps) => {
  const { data, orgId } = props;
  const { t } = useTranslation('aico');
  return (
    <>
      <QuotaRequestPanel {...props} />
      {data.assistantsEnabled && (
        <Link to={workspacePath(orgId, 'assistants', '')}>{t('workspace.assistants')}</Link>
      )}
      <Panel title={t('workspace.privacy')}>
        <Block padding={14} variant="filled">
          <Flexbox horizontal align="start" gap={10}>
            <Icon
              color={cssVar.colorSuccess}
              icon={ShieldCheckIcon}
              size={18}
              style={{ flex: 'none', marginTop: 2 }}
            />
            <Flexbox gap={4} style={{ minWidth: 0 }}>
              <Text fontSize={13}>{t('workspace.privacyHint')}</Text>
              {data.notice && (
                <Text fontSize={12} type="secondary">
                  {t('workspace.noticeVersion')} · {data.notice}
                </Text>
              )}
            </Flexbox>
          </Flexbox>
        </Block>
      </Panel>
    </>
  );
};

const Review = ({
  request,
  unit,
  ...props
}: WorkspaceProps & { request: QuotaRequest; unit: CreditUnit }) => {
  const { data, orgId, refresh } = props;
  const { t, i18n } = useTranslation('aico');
  const { search } = useLocation();
  const [raw, setRaw] = useState(
    request.requested !== null ? amountInput(request.requested, unit) : '',
  );
  const [period, setPeriod] = useState<Period>('monthly');
  const [permanent, setPermanent] = useState(false);
  const [reason, setReason] = useState('');
  const member = data.members.find((row) => row.id === request.orgMemberId);
  const team = data.teams.find((row) => row.id === request.teamId);
  const status = statuses.find((key) => key === request.status);
  const self = request.orgMemberId === data.id;
  const amount = parseAmount(raw, unit);
  const initial = request.kind === 'initial';
  const canReview =
    !!member &&
    !!team &&
    canReviewQuota({
      approverId: data.id,
      delegate: team.delegate,
      managedTeamIds: data.managedTeamIds,
      manager: data.manager,
      memberId: member.id,
      memberRole: member.role,
      memberTeamAdmin: member.teamAdmin,
      soleOwner: canSelfApprove(data.role, data.members),
      status: request.status,
      teamCap: team.cap,
      teamId: team.id,
    });
  const mayEscalate = canReview && !data.manager;
  const decide = (decision: 'approve' | 'reject' | 'escalate') =>
    lambdaClient.organization.decideQuota.mutate({
      orgId,
      requestId: request.id,
      decision,
      reason: reason.trim() || undefined,
      ...(decision === 'approve'
        ? {
            amount,
            period: initial ? period : undefined,
            permanent: !initial && permanent,
            confirmSelf: self,
          }
        : {}),
    });
  const teamCapLeft = team && team.cap !== null ? team.cap - team.committed : null;
  return (
    <Block gap={14} padding={16} variant="outlined">
      <Flexbox horizontal align="start" gap={12} justify="space-between" wrap="wrap">
        <Person
          name={member?.name ?? t('org.member')}
          note={team?.name}
          size={32}
          to={member ? workspacePath(orgId, 'members', search, member.id) : undefined}
        />
        <Flexbox horizontal align="center" gap={8} wrap="wrap">
          <RequestSize request={request} unit={unit} />
          {status && (
            <Tag color={statusColor(status)} size="small">
              {t(`workspace.status.${status}`)}
            </Tag>
          )}
        </Flexbox>
      </Flexbox>

      {request.reason && (
        <p className={orgStyles.quote} dir="auto">
          «{request.reason}»
        </p>
      )}
      {request.decisionReason && (
        <Text dir="auto" fontSize={12} type="secondary">
          {request.decisionReason}
        </Text>
      )}

      <Flexbox horizontal align="center" gap={16} justify="space-between" wrap="wrap">
        {member && (
          <div style={{ flex: '1 1 220px', maxWidth: 280 }}>
            <BudgetBar limit={member.amount} unit={unit} used={member.spent} />
          </div>
        )}
        <Flexbox horizontal align="center" gap={6} wrap="wrap">
          {team && (
            <Tag
              size="small"
              color={
                teamCapLeft !== null &&
                request.requested !== null &&
                teamCapLeft < request.requested
                  ? 'gold'
                  : undefined
              }
            >
              {team.name} ·{' '}
              {teamCapLeft === null
                ? t('workspace.unlimited')
                : formatCredit(teamCapLeft, i18n.language, unit)}
            </Tag>
          )}
          <Tag size="small" variant="borderless">
            {t('invite.expires', { date: localDate(request.expiresAt, i18n.language) })}
          </Tag>
        </Flexbox>
      </Flexbox>

      {openRequest(request) &&
        (!data.fundingEnabled ? (
          <Text type="secondary">{t('workspace.paused')}</Text>
        ) : (
          <div className={orgStyles.form}>
            {canReview && (
              <>
                {initial ? (
                  <div className={orgStyles.formGrid}>
                    <AmountInput
                      unit={unit}
                      value={raw}
                      label={t(
                        unit === 'usd' ? 'workspace.approveAmountUsd' : 'workspace.approveAmount',
                      )}
                      onChange={setRaw}
                    />
                    <PeriodInput value={period} onChange={setPeriod} />
                  </div>
                ) : (
                  <>
                    <AmountInput
                      unit={unit}
                      value={raw}
                      label={t(
                        unit === 'usd' ? 'workspace.approveAmountUsd' : 'workspace.approveAmount',
                      )}
                      onChange={setRaw}
                    />
                    {data.manager && (
                      <div className={orgStyles.switchInline}>
                        <Switch
                          checked={permanent}
                          label={t('workspace.permanent')}
                          onChange={setPermanent}
                        />
                      </div>
                    )}
                  </>
                )}
                <TextArea
                  autoSize={{ maxRows: 5, minRows: 2 }}
                  label={self ? t('workspace.selfReason') : t('workspace.reason')}
                  maxLength={500}
                  placeholder={self ? t('workspace.selfReason') : t('workspace.reason')}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </>
            )}
            <Flexbox horizontal align="center" gap={8} wrap="wrap">
              {canReview && (
                <Action
                  primary
                  action={() => decide('approve')}
                  refresh={refresh}
                  confirmation={t(self ? 'workspace.confirmSelf' : 'workspace.approveHint', {
                    name: member?.name,
                    amount: formatCredit(amount ?? 0, i18n.language, unit),
                  })}
                  disabled={
                    !amount ||
                    (request.requested !== null && amount > request.requested) ||
                    (self && !reason.trim())
                  }
                >
                  {t('workspace.approve')}
                </Action>
              )}
              {canReview && !self && (
                <Action
                  danger
                  action={() => decide('reject')}
                  confirmation={t('workspace.rejectHint')}
                  refresh={refresh}
                >
                  {t('workspace.reject')}
                </Action>
              )}
              {mayEscalate && (
                <Action action={() => decide('escalate')} refresh={refresh}>
                  {t('workspace.escalate')}
                </Action>
              )}
              {data.manager && (
                <Link to={workspacePath(orgId, 'members', search)}>
                  {t('workspace.reallocate')}
                </Link>
              )}
            </Flexbox>
          </div>
        ))}
    </Block>
  );
};

export const Requests = ({
  teamId,
  memberId,
  ...props
}: WorkspaceProps & { memberId?: string; teamId?: string }) => {
  const { t, i18n } = useTranslation('aico');
  const { unit } = useOrgDisplayUnit();
  const { search } = useLocation();
  const { data, orgId } = props;
  const [view, setView] = useState<'open' | 'history'>('open');
  const [query, setQuery] = useState('');

  const memberById = new Map(data.members.map((item) => [item.id, item]));
  const teamById = new Map(data.teams.map((item) => [item.id, item]));

  const rows = data.requests.filter(
    (row) =>
      (data.manager || row.orgMemberId !== data.id) &&
      (!teamId || row.teamId === teamId) &&
      (!memberId || row.orgMemberId === memberId),
  );
  const text = query.trim().toLowerCase();
  const matches = (row: QuotaRequest) => {
    if (!text) return true;
    const member = memberById.get(row.orgMemberId);
    const team = teamById.get(row.teamId);
    return [member?.name, team?.name, row.reason, row.decisionReason]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(text);
  };
  const open = rows.filter((row) => openRequest(row));
  const history = rows.filter((row) => !openRequest(row));
  const openFiltered = open.filter(matches);
  const historyFiltered = history.filter(matches);

  return (
    <Flexbox gap={12}>
      <Flexbox horizontal align="center" gap={8} justify="space-between" wrap="wrap">
        <Segmented<'open' | 'history'>
          value={view}
          options={[
            {
              label: `${t('workspace.open')} ${open.length.toLocaleString(i18n.language)}`,
              value: 'open',
            },
            {
              label: `${t('workspace.history')} ${history.length.toLocaleString(i18n.language)}`,
              value: 'history',
            },
          ]}
          onChange={setView}
        />
        {!memberId && rows.length > 0 && (
          <div className={orgStyles.searchField}>
            <SearchBar
              allowClear
              aria-label={t('workspace.search')}
              placeholder={t('workspace.search')}
              value={query}
              onInputChange={setQuery}
            />
          </div>
        )}
      </Flexbox>

      {view === 'history' ? (
        <Surface bleed className={orgStyles.surface}>
          <Table<QuotaRequest>
            className={orgStyles.table}
            dataSource={historyFiltered}
            pagination={{ hideOnSinglePage: true, pageSize: 10, showSizeChanger: false }}
            rowKey="id"
            scroll={{ x: memberId ? 560 : 760 }}
            size="small"
            columns={[
              ...(!memberId
                ? [
                    {
                      key: 'member',
                      title: t('org.member'),
                      width: 200,
                      render: (_: unknown, row: QuotaRequest) => {
                        const member = memberById.get(row.orgMemberId);
                        const team = teamById.get(row.teamId);
                        return (
                          <Person
                            name={member?.name ?? t('org.member')}
                            note={team?.name}
                            to={
                              member
                                ? workspacePath(orgId, 'members', search, member.id)
                                : undefined
                            }
                          />
                        );
                      },
                    },
                  ]
                : []),
              {
                key: 'request',
                title: t('workspace.requests'),
                width: 260,
                render: (_, row) => {
                  const amount = row.approved ?? row.requested;
                  return (
                    <Flexbox gap={2}>
                      <Flexbox horizontal align="baseline" gap={6} wrap="wrap">
                        <Text strong fontSize={13}>
                          {row.kind === 'initial'
                            ? t('workspace.initial')
                            : t('workspace.increase', {
                                rate: row.rate?.toLocaleString(i18n.language) ?? '',
                              })}
                        </Text>
                        {amount !== null && <DualCredit micro={amount} unit={unit} />}
                      </Flexbox>
                      {row.reason && (
                        <Text dir="auto" fontSize={12} type="secondary">
                          {row.reason}
                        </Text>
                      )}
                    </Flexbox>
                  );
                },
              },
              {
                key: 'result',
                title: t('workspace.result'),
                width: 220,
                render: (_, row) => {
                  const status = statuses.find((key) => key === row.status);
                  return (
                    <Flexbox align="start" gap={4}>
                      {status && (
                        <Tag color={statusColor(status)} size="small">
                          {t(`workspace.status.${status}`)}
                        </Tag>
                      )}
                      {row.decisionReason && (
                        <Text dir="auto" fontSize={12} type="secondary">
                          {row.decisionReason}
                        </Text>
                      )}
                    </Flexbox>
                  );
                },
              },
              {
                key: 'date',
                title: t('wallet.columns.date'),
                width: 150,
                render: (_, row) => (
                  <Text fontSize={12} type="secondary">
                    {localDate(row.expiresAt, i18n.language)}
                  </Text>
                ),
              },
            ]}
            locale={{
              emptyText: (
                <Empty
                  icon={InboxIcon}
                  title={query ? t('workspace.noMatches') : t('workspace.noRequests')}
                />
              ),
            }}
          />
        </Surface>
      ) : openFiltered.length > 0 ? (
        <Flexbox gap={12}>
          {openFiltered.map((request) => (
            <Review key={`${request.id}:${unit}`} {...props} request={request} unit={unit} />
          ))}
        </Flexbox>
      ) : (
        <Empty
          icon={InboxIcon}
          title={query ? t('workspace.noMatches') : t('workspace.noRequests')}
        />
      )}
    </Flexbox>
  );
};
