import { Flexbox, Input, Select, Switch, Tag, Text } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';

import { lambdaClient } from '@/libs/trpc/client';

import { Action, AmountInput, BudgetBar, Directory, Panel, PeriodInput } from './Controls';
import { Inbox } from './Overview';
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

const RequestSummary = ({ request, unit }: { request: QuotaRequest; unit: CreditUnit }) => {
  const { t, i18n } = useTranslation('aico');
  const status = statuses.find((key) => key === request.status);
  const amount = request.approved ?? request.requested;
  return (
    <Flexbox gap={4}>
      <Flexbox horizontal align="center" gap={8} wrap="wrap">
        <Text strong>
          {request.kind === 'initial'
            ? t('workspace.initial')
            : t('workspace.increase', {
                rate: request.rate?.toLocaleString(i18n.language) ?? '',
              })}
        </Text>
        {amount !== null && <Text>{formatCredit(amount, i18n.language, unit)}</Text>}
        {status && (
          <Tag color={statusColor(status)} size="small">
            {t(`workspace.status.${status}`)}
          </Tag>
        )}
      </Flexbox>
      {openRequest(request) && (
        <Text type="secondary">
          {t('invite.expires', { date: localDate(request.expiresAt, i18n.language) })}
        </Text>
      )}
      {request.reason && <Text dir="auto">{request.reason}</Text>}
      {request.decisionReason && <Text dir="auto">{request.decisionReason}</Text>}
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
  const mode = requestMode(own, status);
  const initial = mode === 'initial';
  return (
    <Panel title={t('workspace.requests')}>
      {pending ? (
        <>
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
        </>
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
          <Input
            aria-label={t('workspace.reason')}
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
      {(!pending || history.length > 1) && (
        <Directory
          empty={t('workspace.noRequests')}
          render={(request) => <RequestSummary request={request} unit={unit} />}
          rows={history.filter((row) => row !== pending)}
        />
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
      <Panel title={t('workspace.inbox')}>
        <Inbox data={data} orgId={orgId} />
      </Panel>
      <Panel title={t('workspace.privacy')}>
        <Text>{t('workspace.privacyHint')}</Text>
        {data.notice && (
          <Text type="secondary">
            {t('workspace.noticeVersion')} · {data.notice}
          </Text>
        )}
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
  return (
    <Panel
      extra={
        team ? (
          <Tag size="small">
            {team.name} ·{' '}
            {team.cap === null
              ? t('workspace.unlimited')
              : formatCredit(team.cap - team.committed, i18n.language, unit)}
          </Tag>
        ) : undefined
      }
      title={
        member ? (
          <Link to={workspacePath(orgId, 'members', search, member.id)}>{member.name}</Link>
        ) : (
          t('org.member')
        )
      }
    >
      <RequestSummary request={request} unit={unit} />
      {member && member.amount > 0 && (
        <BudgetBar limit={member.amount} unit={unit} used={member.spent} />
      )}
      {openRequest(request) &&
        (!data.fundingEnabled ? (
          <Text>{t('workspace.paused')}</Text>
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
                    <div className={orgStyles.compactField}>
                      <AmountInput
                        unit={unit}
                        value={raw}
                        label={t(
                          unit === 'usd' ? 'workspace.approveAmountUsd' : 'workspace.approveAmount',
                        )}
                        onChange={setRaw}
                      />
                    </div>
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
              </>
            )}
            {canReview && (
              <Input
                aria-label={t('workspace.reason')}
                maxLength={500}
                placeholder={self ? t('workspace.selfReason') : t('workspace.reason')}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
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
    </Panel>
  );
};

export const Requests = ({
  teamId,
  memberId,
  ...props
}: WorkspaceProps & { memberId?: string; teamId?: string }) => {
  const { t } = useTranslation('aico');
  const { unit } = useOrgDisplayUnit();
  const { data } = props;
  const rows = data.requests.filter(
    (row) =>
      (data.manager || row.orgMemberId !== data.id) &&
      (!teamId || row.teamId === teamId) &&
      (!memberId || row.orgMemberId === memberId),
  );
  return (
    <Directory
      empty={t('workspace.noRequests')}
      rows={[...rows].sort((a, b) => Number(openRequest(b)) - Number(openRequest(a)))}
      search={(row) => data.members.find((item) => item.id === row.orgMemberId)?.name ?? ''}
      render={(request) => (
        <Review key={`${request.id}:${unit}`} {...props} request={request} unit={unit} />
      )}
    />
  );
};
