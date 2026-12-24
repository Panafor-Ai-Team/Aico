import { Flexbox, Input, Select, Switch, Table, Text } from '@lobehub/ui';
import { MetricStrip } from '@lobehub/ui/dashboard';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';

import { ArchiveTeamButton } from '@/features/OrgAdmin/ArchiveTeamButton';
import { TeamModelsForm } from '@/features/OrgAdmin/TeamModelsForm';
import OrgAssistants from '@/features/OrgAssistants';
import { OrgRecommendations, OrgReport } from '@/features/OrgReporting';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';

import {
  Action,
  AmountInput,
  creditSummary,
  Directory,
  DualCredit,
  Failure,
  Panel,
  PeriodInput,
} from './Controls';
import { Members } from './Members';
import {
  amountInput,
  companionUnit,
  type CreditUnit,
  formatCredit,
  parseAmount,
  parseSeats,
  workspacePath,
} from './policy';
import { orgStyles } from './styles';
import type { Period, Team, WorkspaceProps } from './types';
import { useOrgDisplayUnit } from './unit';
import { useWorkspaceTab, WorkspaceTabs } from './WorkspaceTabs';

type TeamProps = WorkspaceProps & { team: Team };

const TeamSummary = ({ team, data }: TeamProps) => {
  const { unit } = useOrgDisplayUnit();
  const altUnit = companionUnit(unit);
  const { t, i18n } = useTranslation('aico');
  const count = data.members.filter((row) => row.teamId === team.id).length;
  const figure = (value: ReactNode, note?: ReactNode) => (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <span className={orgStyles.kpi}>{value}</span>
      {note && <span className={orgStyles.hint}>{note}</span>}
    </span>
  );
  return (
    <MetricStrip
      size="small"
      variant="split"
      items={[
        {
          label: t('org.stat.members'),
          value: figure(count.toLocaleString(i18n.language), undefined),
          hint: team.seats !== null ? `/ ${team.seats.toLocaleString(i18n.language)}` : undefined,
        },
        {
          label: t('org.stat.allocated'),
          value: figure(
            creditSummary(team.committed, i18n.language, unit),
            creditSummary(team.committed, i18n.language, altUnit),
          ),
        },
        {
          label: t('workspace.capacity'),
          value: figure(
            team.cap === null
              ? t('workspace.unlimited')
              : creditSummary(team.cap - team.committed, i18n.language, unit),
            team.cap === null
              ? undefined
              : creditSummary(team.cap - team.committed, i18n.language, altUnit),
          ),
        },
      ]}
    />
  );
};

export const Teams = (props: WorkspaceProps) => {
  const { data, orgId, refresh } = props;
  const { t } = useTranslation('aico');
  const { search } = useLocation();
  const mobile = useIsMobile();
  const [name, setName] = useState('');
  const teams = data.teams.filter((row) => data.manager || data.managedTeamIds.includes(row.id));
  return (
    <>
      {data.manager && (
        <Panel title={t('org.teamCreate')}>
          <Flexbox horizontal align="start" gap={8} wrap="wrap">
            <Flexbox flex={1} style={{ minWidth: 140 }}>
              <Input
                aria-label={t('org.teamName')}
                maxLength={80}
                placeholder={t('org.teamName')}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Flexbox>
            <Action
              primary
              disabled={!name.trim()}
              refresh={refresh}
              action={() =>
                lambdaClient.organization.createTeam.mutate({ orgId, name: name.trim() })
              }
              onSaved={() => setName('')}
            >
              {t('org.teamCreate')}
            </Action>
          </Flexbox>
        </Panel>
      )}
      {mobile || teams.length < 2 ? (
        <Directory
          empty={t('org.teamsHint')}
          rows={teams}
          search={(team) => team.name + ' ' + team.slug}
          render={(team) => (
            <Panel
              title={<Link to={workspacePath(orgId, 'teams', search, team.id)}>{team.name}</Link>}
            >
              <TeamSummary {...props} team={team} />
            </Panel>
          )}
        />
      ) : (
        <TeamTable data={data} orgId={orgId} teams={teams} />
      )}
    </>
  );
};

const TeamTable = ({
  data,
  orgId,
  teams,
}: Pick<WorkspaceProps, 'data' | 'orgId'> & { teams: Team[] }) => {
  const { unit } = useOrgDisplayUnit();
  const { t, i18n } = useTranslation('aico');
  const { search } = useLocation();
  const [query, setQuery] = useState('');
  const count = new Map<string, number>();
  for (const member of data.members) {
    if (member.teamId) count.set(member.teamId, (count.get(member.teamId) ?? 0) + 1);
  }
  const filtered = teams.filter((team) =>
    (team.name + ' ' + team.slug).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const remaining = (team: Team) => (team.cap === null ? Infinity : team.cap - team.committed);
  return (
    <Panel
      bleed
      title={t('org.tabs.teams')}
      extra={
        <Input
          aria-label={t('workspace.search')}
          placeholder={t('workspace.search')}
          style={{ width: 220 }}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      }
    >
      {filtered.length === 0 ? (
        <Text role="status" style={{ padding: 16 }}>
          {t('workspace.noMatches')}
        </Text>
      ) : (
        <Table
          className={orgStyles.table}
          dataSource={filtered}
          pagination={{ pageSize: 12, showSizeChanger: false }}
          rowKey="id"
          scroll={{ x: 600 }}
          columns={[
            {
              key: 'name',
              title: t('org.teamName'),
              sorter: (a, b) => a.name.localeCompare(b.name),
              render: (_, team) => (
                <Link to={workspacePath(orgId, 'teams', search, team.id)}>{team.name}</Link>
              ),
            },
            {
              key: 'seats',
              title: t('org.stat.members'),
              sorter: (a, b) => (count.get(a.id) ?? 0) - (count.get(b.id) ?? 0),
              render: (_, team) => (
                <Text>
                  {(count.get(team.id) ?? 0).toLocaleString(i18n.language)}
                  {team.seats !== null && ' / ' + team.seats.toLocaleString(i18n.language)}
                </Text>
              ),
            },
            {
              key: 'allocated',
              title: t('org.stat.allocated'),
              sorter: (a, b) => a.committed - b.committed,
              render: (_, team) => <DualCredit micro={team.committed} unit={unit} />,
            },
            {
              key: 'remaining',
              title: t('workspace.capacity'),
              sorter: (a, b) => remaining(a) - remaining(b),
              render: (_, team) =>
                team.cap === null ? (
                  t('workspace.unlimited')
                ) : (
                  <DualCredit micro={remaining(team)} unit={unit} />
                ),
            },
          ]}
        />
      )}
    </Panel>
  );
};

const Limits = ({ team, orgId, refresh }: TeamProps) => {
  const { unit } = useOrgDisplayUnit();
  const { t } = useTranslation('aico');
  const [raw, setRaw] = useState(team.cap === null ? '' : amountInput(team.cap, unit));
  const [seatValue, setSeats] = useState(String(team.seats ?? ''));
  const [defaultRaw, setDefault] = useState(
    team.defaultAmount ? amountInput(team.defaultAmount, unit) : '',
  );
  const defaultAmount = defaultRaw ? parseAmount(defaultRaw, unit) : null;
  const [defaultPeriod, setPeriod] = useState<Period>(
    team.defaultPeriod === 'daily' || team.defaultPeriod === 'weekly'
      ? team.defaultPeriod
      : 'monthly',
  );
  const [teamType, setType] = useState(team.teamType ?? '');
  const [delegate, setDelegate] = useState(team.delegate);
  const cap = raw ? parseAmount(raw, unit) : null;
  const seats = seatValue ? parseSeats(seatValue) : null;
  const invalid =
    defaultAmount === undefined ||
    defaultAmount === 0 ||
    cap === undefined ||
    seats === undefined ||
    (delegate && cap === null);
  return (
    <Panel title={t('workspace.limits')}>
      <Text type="secondary">{t('workspace.limitsHint')}</Text>
      <AmountInput
        label={t(unit === 'usd' ? 'workspace.capUsd' : 'workspace.cap')}
        unit={unit}
        value={raw}
        onChange={setRaw}
      />
      <label>
        {t('workspace.seats')}
        <Input
          dir="ltr"
          inputMode="numeric"
          maxLength={8}
          value={seatValue}
          onChange={(event) => setSeats(event.target.value)}
        />
      </label>
      <Input
        label={t('workspace.teamType')}
        maxLength={40}
        value={teamType}
        onChange={(event) => setType(event.target.value)}
      />
      <AmountInput
        label={t(unit === 'usd' ? 'workspace.defaultBudgetUsd' : 'workspace.defaultBudget')}
        unit={unit}
        value={defaultRaw}
        onChange={setDefault}
      />
      {!!defaultAmount && <PeriodInput value={defaultPeriod} onChange={setPeriod} />}
      <Switch checked={delegate} label={t('workspace.delegate')} onChange={setDelegate} />
      {invalid && <Text role="alert">{t('workspace.invalidLimits')}</Text>}
      <Action
        primary
        confirmation={t('workspace.limitsConfirm', { name: team.name })}
        disabled={invalid}
        refresh={refresh}
        success={t('workspace.saved')}
        action={() =>
          lambdaClient.organization.setTeamLimits.mutate({
            orgId,
            teamId: team.id,
            cap: cap ?? null,
            seats: seats ?? null,
            delegate,
            revision: team.revision,
            defaultAmount: defaultAmount ?? null,
            defaultPeriod: defaultAmount ? defaultPeriod : null,
            teamType: teamType.trim() || null,
          })
        }
      >
        {t('workspace.saveLimits')}
      </Action>
    </Panel>
  );
};

const Appointments = ({ team, orgId, data, refresh }: TeamProps) => {
  const { t } = useTranslation('aico');
  const [memberId, setMemberId] = useState<string>();
  const eligible = data.members.filter(
    (row) => row.role === 'member' && !team.adminIds.includes(row.id),
  );
  const member = eligible.find((row) => row.id === memberId);
  return (
    <Panel title={t('workspace.admins')}>
      <Text type="secondary">{t('workspace.adminsHint')}</Text>
      <Directory
        empty={t('workspace.noAdmins')}
        rows={data.members.filter((row) => team.adminIds.includes(row.id))}
        render={(admin) => (
          <Flexbox horizontal align="center" gap={12} justify="space-between" wrap="wrap">
            <Text>{admin.name}</Text>
            <Action
              danger
              confirmation={t('workspace.revokeHint', { name: admin.name, team: team.name })}
              refresh={refresh}
              action={() =>
                lambdaClient.organization.setTeamAdmin.mutate({
                  orgId,
                  teamId: team.id,
                  memberId: admin.id,
                  generation: admin.generation,
                  enabled: false,
                })
              }
            >
              {t('workspace.revokeAdmin')}
            </Action>
          </Flexbox>
        )}
      />
      {eligible.length > 0 && (
        <>
          <Select
            showSearch
            label={t('org.member')}
            options={eligible.map((row) => ({ label: row.name, value: row.id }))}
            value={member?.id ?? null}
            onChange={setMemberId}
          />
          {member && (
            <Action
              confirmation={t('workspace.appointHint', { name: member.name, team: team.name })}
              refresh={refresh}
              action={() =>
                lambdaClient.organization.setTeamAdmin.mutate({
                  orgId,
                  teamId: team.id,
                  memberId: member.id,
                  generation: member.generation,
                  enabled: true,
                })
              }
              onSaved={() => setMemberId(undefined)}
            >
              {t('workspace.appoint')}
            </Action>
          )}
        </>
      )}
    </Panel>
  );
};

const TeamSettings = (props: TeamProps) => {
  const { data, team, orgId, refresh } = props;
  const { unit } = useOrgDisplayUnit();
  const { t } = useTranslation('aico');
  const navigate = useNavigate();
  const models = useClientDataSWR(
    ['org-team-models', orgId, data.id, data.generation],
    () => lambdaClient.organization.listTeams.query({ orgId }),
    { keepPreviousData: false },
  );
  const current = models.data?.find((row) => row.id === team.id);
  return (
    <>
      <Limits key={`${team.revision}:${unit}`} {...props} />
      <Appointments {...props} />
      <Panel title={t('org.columns.models')}>
        {models.error ? (
          <Failure retry={models.mutate} />
        ) : current ? (
          <>
            <TeamModelsForm
              orgId={orgId}
              readOnly={false}
              teams={[current]}
              unit={unit}
              onSaved={() => models.mutate()}
            />
            {current.canArchive && (
              <ArchiveTeamButton
                orgId={orgId}
                team={team}
                teams={data.teams}
                onArchived={async () => {
                  await refresh();
                  navigate(workspacePath(orgId, 'teams', ''), { replace: true });
                }}
              />
            )}
          </>
        ) : (
          <Text>{t('org.loading')}</Text>
        )}
      </Panel>
    </>
  );
};

export const TeamWorkspace = (props: TeamProps) => {
  const { data, orgId, team } = props;
  const { unit } = useOrgDisplayUnit();
  const { t } = useTranslation('aico');
  const { search } = useLocation();
  const [tab, setTab] = useWorkspaceTab('teamTab', data.reportingEnabled ? 'report' : 'members');
  const tabs = [
    ...(data.reportingEnabled ? [{ key: 'report', label: t('org.tabs.overview') }] : []),
    { key: 'members', label: t('org.tabs.members') },
    ...(data.assistantsEnabled ? [{ key: 'assistants', label: t('workspace.assistants') }] : []),
    { key: 'settings', label: t('org.tabs.settings') },
  ];
  const active = tabs.some((row) => row.key === tab) ? tab : 'members';
  return (
    <>
      {(data.manager || data.managedTeamIds.length > 1) && (
        <Link to={workspacePath(orgId, 'teams', search)}>{t('org.tabs.teams')}</Link>
      )}
      <Text strong as="h2" className={orgStyles.h2}>
        {team.name}
      </Text>
      <TeamSummary {...props} />
      <WorkspaceTabs activeKey={active} items={tabs} onChange={setTab} />
      {active === 'report' && (
        <>
          <OrgReport orgId={orgId} teamId={team.id} unit={unit} zone={data.zone ?? undefined} />
          <OrgRecommendations orgId={orgId} teamId={team.id} />
        </>
      )}
      {active === 'members' && <Members {...props} teamId={team.id} />}
      {active === 'assistants' && <OrgAssistants orgId={orgId} teamId={team.id} />}
      {active === 'settings' &&
        (data.manager ? <TeamSettings {...props} /> : <ReadOnlySettings team={team} unit={unit} />)}
    </>
  );
};

const ReadOnlySettings = ({ team, unit }: { team: Team; unit: CreditUnit }) => {
  const { t, i18n } = useTranslation('aico');
  const period = (['daily', 'weekly', 'monthly'] as const).find(
    (value) => value === team.defaultPeriod,
  );
  return (
    <Panel title={t('workspace.limits')}>
      {team.teamType && (
        <Text>
          {t('workspace.teamType')} · {team.teamType}
        </Text>
      )}
      <Text>
        {t(unit === 'usd' ? 'workspace.capUsd' : 'workspace.cap')} ·{' '}
        {team.cap === null ? t('workspace.unlimited') : formatCredit(team.cap, i18n.language, unit)}
      </Text>
      {team.seats !== null && (
        <Text>
          {t('workspace.seats')} · {team.seats}
        </Text>
      )}
      {team.defaultAmount !== null && period && (
        <Text>
          {t(unit === 'usd' ? 'workspace.defaultBudgetUsd' : 'workspace.defaultBudget')} ·{' '}
          {formatCredit(team.defaultAmount, i18n.language, unit)} · {t(`org.period.${period}`)}
        </Text>
      )}
      <Switch disabled checked={team.delegate} label={t('workspace.delegate')} />
    </Panel>
  );
};
