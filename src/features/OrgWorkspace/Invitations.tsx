import { Empty, Flexbox, Input, SearchBar, Select, Table, Text } from '@lobehub/ui';
import { Surface } from '@lobehub/ui/dashboard';
import { MailOpenIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { presentInviteLink } from '@/features/OrgAdmin/InviteLinkModal';
import { isValidIranianPhoneNumber } from '@/libs/better-auth/phone';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';

import {
  Action,
  AmountInput,
  DualCredit,
  Failure,
  Panel,
  PeriodInput,
  PersonAvatar,
} from './Controls';
import { formatCredit, localDate, parseAmount } from './policy';
import { orgStyles } from './styles';
import type { Period, WorkspaceProps } from './types';
import { useOrgDisplayUnit } from './unit';

const Invite = ({ data, orgId, teamId, refresh }: WorkspaceProps & { teamId?: string }) => {
  const { unit } = useOrgDisplayUnit();
  const { t, i18n } = useTranslation('aico');
  const [identifierType, setType] = useState<'email' | 'phone'>('email');
  const [identifier, setIdentifier] = useState('');
  const [role, setRole] = useState<'admin' | 'member'>('member');
  const teams = data.teams.filter((row) => data.manager || data.managedTeamIds.includes(row.id));
  const [team, setTeam] = useState(
    teamId ?? teams.find((row) => row.isDefault)?.id ?? teams[0]?.id,
  );
  const [raw, setRaw] = useState('');
  const [period, setPeriod] = useState<Period>('monthly');
  const [assigned, setAssigned] = useState<string[]>([]);
  const library = useClientDataSWR(
    data.manager && data.assistantsEnabled
      ? ['org-invite-library', orgId, data.id, data.generation]
      : null,
    () => lambdaClient.organization.listOrgAssistantLibrary.query({ orgId }),
    { keepPreviousData: false },
  );
  const assistants = library.data?.assistants.filter((row) => row.status === 'active') ?? [];
  const amount = raw ? parseAmount(raw, unit) : 0;
  const phone = identifierType === 'phone';
  const valid = phone
    ? isValidIranianPhoneNumber(identifier.trim())
    : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier.trim());
  return (
    <Panel title={t('org.invite.title')}>
      <div className={orgStyles.formGrid}>
        <Select
          label={t('org.invite.type')}
          value={identifierType}
          options={[
            { label: t('org.invite.email'), value: 'email' },
            { label: t('org.invite.phone'), value: 'phone' },
          ]}
          onChange={setType}
        />
        <Flexbox gap={4} style={{ minWidth: 0 }}>
          <Input
            className={orgStyles.ltrInput}
            dir="ltr"
            label={t(phone ? 'org.invite.phone' : 'org.invite.email')}
            maxLength={200}
            placeholder={t(phone ? 'org.invite.phonePlaceholder' : 'org.invite.emailPlaceholder')}
            type={phone ? 'tel' : 'email'}
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
          />
          {identifier && !valid && (
            <Text role="alert" type="danger">
              {t(phone ? 'org.invite.invalidPhone' : 'workspace.invalidEmail')}
            </Text>
          )}
        </Flexbox>
        {data.manager && (
          <Select
            label={t('org.invite.role')}
            value={role}
            options={[
              { label: t('org.role.member'), value: 'member' },
              { label: t('org.role.admin'), value: 'admin' },
            ]}
            onChange={setRole}
          />
        )}
        <Select
          showSearch
          label={t('org.team')}
          options={teams.map((row) => ({ label: row.name, value: row.id }))}
          value={team}
          onChange={setTeam}
        />
        {data.manager && data.fundingEnabled && (
          <>
            <AmountInput
              label={t(unit === 'usd' ? 'workspace.promiseUsd' : 'workspace.promise')}
              unit={unit}
              value={raw}
              onChange={setRaw}
            />
            {!!amount && <PeriodInput value={period} onChange={setPeriod} />}
            <div className={orgStyles.formSpanFull}>
              <Text type="secondary">{t('workspace.promiseHint')}</Text>
            </div>
          </>
        )}
        {data.manager && data.assistantsEnabled && (
          <div className={orgStyles.formSpanFull}>
            {library.error ? (
              <Failure retry={library.mutate} />
            ) : (
              assistants.length > 0 && (
                <Select
                  showSearch
                  label={t('workspace.assistants')}
                  mode="multiple"
                  value={assigned}
                  options={assistants.map((row) => ({
                    label: row.name,
                    value: row.id,
                    disabled: assigned.length >= 20 && !assigned.includes(row.id),
                  }))}
                  onChange={(value) => setAssigned(value ?? [])}
                />
              )
            )}
          </div>
        )}
        <div className={orgStyles.formSpanFull}>
          <Action
            primary
            refresh={refresh}
            action={async () => {
              const result = await lambdaClient.organization.inviteMember.mutate({
                identifierType,
                identifierValue: identifier.trim(),
                orgId,
                role,
                targetTeamId: team,
                promisedAmountMicroUsd: amount || undefined,
                promisedPeriod: amount ? period : undefined,
                assistantIds: assigned.length ? assigned : undefined,
              });
              presentInviteLink(result.inviteUrl);
              setIdentifier('');
              setAssigned([]);
              setRole('member');
              setRaw('');
            }}
            confirmation={
              amount
                ? t('workspace.applyHint', {
                    count: 1,
                    target: `${formatCredit(amount, i18n.language, unit)} · ${t(`org.period.${period}`)}`,
                  })
                : undefined
            }
            disabled={
              !valid ||
              !teams.some((row) => row.id === team) ||
              amount === undefined ||
              assigned.some((id) => !assistants.some((row) => row.id === id))
            }
          >
            {t('org.invite.submit')}
          </Action>
        </div>
      </div>
    </Panel>
  );
};

export const Invitations = ({
  tab,
  ...props
}: WorkspaceProps & { tab: string; teamId?: string }) => {
  const { t, i18n } = useTranslation('aico');
  const { orgId, data } = props;
  const { unit } = useOrgDisplayUnit();
  const [query, setQuery] = useState('');
  const roster = useClientDataSWR(
    tab === 'pending' ? ['org-pending', orgId, data.id, data.generation] : null,
    () => lambdaClient.organization.listMembers.query({ orgId }),
    { keepPreviousData: false, focusThrottleInterval: 0 },
  );
  if (tab === 'invite') return <Invite key={unit} {...props} />;
  if (roster.error) return <Failure retry={roster.mutate} />;
  if (!roster.data) return <Text type="secondary">{t('org.loading')}</Text>;
  const scoped = roster.data.invites.filter(
    (row) => !props.teamId || row.targetTeamId === props.teamId,
  );
  const text = query.trim().toLowerCase();
  const filtered = scoped.filter(
    (row) => !text || `${row.identifierValue} ${row.teamName ?? ''}`.toLowerCase().includes(text),
  );
  return (
    <Flexbox gap={12}>
      {scoped.length > 0 && (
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
      <Surface bleed className={orgStyles.surface}>
        <Table
          className={orgStyles.table}
          dataSource={filtered}
          pagination={{ hideOnSinglePage: true, pageSize: 10, showSizeChanger: false }}
          rowKey="id"
          scroll={{ x: 760 }}
          size="small"
          columns={[
            {
              key: 'contact',
              title: t('org.invite.value'),
              render: (_, row) => (
                <span style={{ alignItems: 'center', display: 'inline-flex', gap: 10 }}>
                  <PersonAvatar name={row.identifierValue} size={28} />
                  <bdi dir="ltr" style={{ fontWeight: 500 }}>
                    {row.identifierValue}
                  </bdi>
                </span>
              ),
            },
            {
              key: 'team',
              title: t('org.team'),
              render: (_, row) => (
                <Text type="secondary">{row.teamName ?? t('org.unspecifiedTeam')}</Text>
              ),
            },
            {
              key: 'budget',
              title: t(unit === 'usd' ? 'workspace.promiseUsd' : 'workspace.promise'),
              render: (_, row) =>
                row.promisedAmountMicroUsd ? (
                  <DualCredit micro={row.promisedAmountMicroUsd} unit={unit} />
                ) : (
                  <Text type="secondary">{t('workspace.noBudget')}</Text>
                ),
            },
            {
              key: 'expires',
              title: t('wallet.columns.date'),
              width: 170,
              render: (_, row) => (
                <Text fontSize={12} type="secondary">
                  {t('invite.expires', { date: localDate(row.expiresAt, i18n.language) })}
                </Text>
              ),
            },
            {
              align: 'end',
              key: 'actions',
              title: t('org.columns.actions'),
              width: 220,
              render: (_, row) => (
                <Flexbox horizontal align="center" gap={8} justify="end" wrap="wrap">
                  <Action
                    size="small"
                    action={async () =>
                      presentInviteLink(
                        (
                          await lambdaClient.organization.getInviteLink.query({
                            inviteId: row.id,
                            orgId,
                          })
                        ).inviteUrl,
                      )
                    }
                  >
                    {t('org.invite.showLink')}
                  </Action>
                  <Action
                    danger
                    confirmation={t('workspace.revokeInvite', { name: row.identifierValue })}
                    refresh={roster.mutate}
                    size="small"
                    success={t('org.invite.revoked')}
                    action={() =>
                      lambdaClient.organization.revokeInvite.mutate({ inviteId: row.id, orgId })
                    }
                  >
                    {t('org.revoke')}
                  </Action>
                </Flexbox>
              ),
            },
          ]}
          locale={{
            emptyText: (
              <Empty
                icon={MailOpenIcon}
                title={query ? t('workspace.noMatches') : t('workspace.noInvites')}
              />
            ),
          }}
        />
      </Surface>
    </Flexbox>
  );
};
