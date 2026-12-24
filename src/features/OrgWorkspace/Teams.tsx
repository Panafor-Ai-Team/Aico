import {
  Block,
  Button,
  Empty,
  Flexbox,
  Icon,
  Input,
  SearchBar,
  Segmented,
  Select,
  Switch,
  Table,
  Tag,
  Text,
} from '@lobehub/ui';
import { MetricStrip, Surface } from '@lobehub/ui/dashboard';
import {
  ArrowRightIcon,
  LayoutGridIcon,
  PlusIcon,
  Rows3Icon,
  SearchXIcon,
  SparklesIcon,
  UserPlusIcon,
  UsersRoundIcon,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';

import { ArchiveTeamButton } from '@/features/OrgAdmin/ArchiveTeamButton';
import { TeamModelsForm } from '@/features/OrgAdmin/TeamModelsForm';
import OrgAssistants from '@/features/OrgAssistants';
import { OrgRecommendations, OrgReport } from '@/features/OrgReporting';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';

import {
  Action,
  AmountInput,
  BudgetBar,
  creditSummary,
  Directory,
  DualCredit,
  Failure,
  Panel,
  PeriodInput,
  PersonAvatar,
} from './Controls';
import { Members } from './Members';
import {
  amountInput,
  companionUnit,
  type CreditUnit,
  destinations,
  formatCredit,
  invitePath,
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

const localizedList = (values: string[], language: string) =>
  values.join(language.startsWith('fa') ? '، ' : ', ');

const TeamCard = ({
  data,
  orgId,
  team,
}: Pick<WorkspaceProps, 'data' | 'orgId'> & { team: Team }) => {
  const { unit } = useOrgDisplayUnit();
  const { t, i18n } = useTranslation('aico');
  const { search } = useLocation();
  const names = new Map(data.members.map((row) => [row.id, row.name]));
  const admins = team.adminIds.flatMap((id) => {
    const name = names.get(id);
    return name ? [{ id, name }] : [];
  });
  const count = data.members.filter((row) => row.teamId === team.id).length;
  return (
    <Link className={orgStyles.cardLink} to={workspacePath(orgId, 'teams', search, team.id)}>
      <Block clickable gap={12} padding={16} style={{ height: '100%' }} variant="outlined">
        <Flexbox horizontal align="start" gap={8} justify="space-between">
          <Text strong as="h2" className={orgStyles.h2}>
            {team.name}
          </Text>
          {team.teamType && <Tag size="small">{team.teamType}</Tag>}
        </Flexbox>
        {admins.length ? (
          <Flexbox horizontal align="center" gap={12} wrap="wrap">
            {admins.map((admin) => (
              <span key={admin.id} style={{ alignItems: 'center', display: 'inline-flex', gap: 6 }}>
                <PersonAvatar name={admin.name} size={20} />
                <Text fontSize={13}>{admin.name}</Text>
              </span>
            ))}
          </Flexbox>
        ) : (
          <Text className={orgStyles.hint}>{t('workspace.noAdmins')}</Text>
        )}
        <Flexbox gap={4}>
          <Text className={orgStyles.hint}>{t('org.stat.allocated')}</Text>
          {team.cap === null ? (
            <Flexbox gap={2}>
              <DualCredit micro={team.committed} unit={unit} />
              <Text className={orgStyles.hint}>{t('workspace.unlimited')}</Text>
            </Flexbox>
          ) : (
            <BudgetBar limit={team.cap} unit={unit} used={team.committed} />
          )}
        </Flexbox>
        <Flexbox gap={2}>
          <Text className={orgStyles.hint}>{t('org.stat.members')}</Text>
          <Text fontSize={13}>
            {count.toLocaleString(i18n.language)}
            {team.seats !== null && ' / ' + team.seats.toLocaleString(i18n.language)}
          </Text>
        </Flexbox>
      </Block>
    </Link>
  );
};

export const Teams = (props: WorkspaceProps) => {
  const { data, orgId, refresh } = props;
  const { t } = useTranslation('aico');
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const teams = data.teams.filter((row) => data.manager || data.managedTeamIds.includes(row.id));
  const text = query.trim().toLowerCase();
  const rows = teams.filter((team) =>
    `${team.name} ${team.slug} ${team.teamType ?? ''}`.toLowerCase().includes(text),
  );
  const closeCreate = () => {
    setCreating(false);
    setName('');
  };
  const createPanel = creating && data.manager && (
    <Panel title={t('org.teamCreate')}>
      <Flexbox horizontal align="center" gap={8} wrap="wrap">
        <div className={orgStyles.searchField}>
          <Input
            aria-label={t('org.teamName')}
            maxLength={80}
            placeholder={t('org.teamName')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <Action
          primary
          action={() => lambdaClient.organization.createTeam.mutate({ orgId, name: name.trim() })}
          disabled={!name.trim()}
          refresh={refresh}
          onSaved={closeCreate}
        >
          {t('org.teamCreate')}
        </Action>
        <Button variant="text" onClick={closeCreate}>
          {t('org.sweep.cancel')}
        </Button>
      </Flexbox>
    </Panel>
  );
  if (!teams.length)
    return (
      <>
        {createPanel}
        <Empty
          description={t('org.teamsHint')}
          icon={UsersRoundIcon}
          title={t('workspace.noTeams')}
          action={
            data.manager && !creating
              ? { label: t('org.teamCreate'), onClick: () => setCreating(true) }
              : undefined
          }
        />
      </>
    );
  return (
    <>
      <Flexbox horizontal align="center" gap={8} justify="space-between" wrap="wrap">
        <div className={orgStyles.searchField}>
          <SearchBar
            allowClear
            aria-label={t('workspace.search')}
            placeholder={t('workspace.search')}
            value={query}
            onInputChange={setQuery}
          />
        </div>
        <Flexbox horizontal align="center" gap={8} wrap="wrap">
          <div aria-label={t('workspace.view')} role="group">
            <Segmented<'cards' | 'table'>
              value={view}
              options={[
                {
                  icon: <Icon icon={LayoutGridIcon} />,
                  label: t('workspace.view.cards'),
                  value: 'cards',
                },
                {
                  icon: <Icon icon={Rows3Icon} />,
                  label: t('workspace.view.table'),
                  value: 'table',
                },
              ]}
              onChange={setView}
            />
          </div>
          {data.manager && !creating && (
            <Button icon={PlusIcon} variant="primary" onClick={() => setCreating(true)}>
              {t('org.teamCreate')}
            </Button>
          )}
        </Flexbox>
      </Flexbox>
      {createPanel}
      {rows.length === 0 ? (
        <Empty icon={SearchXIcon} title={t('workspace.noMatches')} />
      ) : view === 'cards' ? (
        <div className={orgStyles.cardGrid}>
          {rows.map((team) => (
            <TeamCard data={data} key={team.id} orgId={orgId} team={team} />
          ))}
        </div>
      ) : (
        <TeamTable data={data} orgId={orgId} teams={rows} />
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
  const names = new Map(data.members.map((row) => [row.id, row.name]));
  const count = new Map<string, number>();
  for (const member of data.members) {
    if (member.teamId) count.set(member.teamId, (count.get(member.teamId) ?? 0) + 1);
  }
  const remaining = (team: Team) => (team.cap === null ? Infinity : team.cap - team.committed);
  return (
    <Surface bleed className={orgStyles.surface}>
      <Table
        className={orgStyles.table}
        dataSource={teams}
        pagination={{ pageSize: 12, showSizeChanger: false }}
        rowKey="id"
        scroll={{ x: 800 }}
        columns={[
          {
            key: 'name',
            title: t('org.teamName'),
            sorter: (a, b) => a.name.localeCompare(b.name),
            render: (_, team) => (
              <Flexbox gap={0}>
                <Link to={workspacePath(orgId, 'teams', search, team.id)}>{team.name}</Link>
                {team.teamType && (
                  <Text fontSize={12} type="secondary">
                    {team.teamType}
                  </Text>
                )}
              </Flexbox>
            ),
          },
          {
            key: 'admins',
            title: t('workspace.admins'),
            render: (_, team) => {
              const admins = team.adminIds
                .map((id) => names.get(id))
                .filter((name): name is string => Boolean(name));
              return admins.length ? (
                <Text fontSize={13}>{localizedList(admins, i18n.language)}</Text>
              ) : (
                <Text fontSize={13} type="secondary">
                  {t('workspace.noAdmins')}
                </Text>
              );
            },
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
            render: (_, team) =>
              team.cap === null ? (
                <DualCredit micro={team.committed} unit={unit} />
              ) : (
                <BudgetBar limit={team.cap} unit={unit} used={team.committed} />
              ),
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
    </Surface>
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
      <div className={orgStyles.formGrid}>
        <AmountInput
          label={t(unit === 'usd' ? 'workspace.capUsd' : 'workspace.cap')}
          unit={unit}
          value={raw}
          onChange={setRaw}
        />
        <Input
          className={orgStyles.ltrInput}
          dir="ltr"
          inputMode="numeric"
          label={t('workspace.seats')}
          maxLength={8}
          value={seatValue}
          onChange={(event) => setSeats(event.target.value)}
        />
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
        <div className={orgStyles.formSpanFull}>
          <div className={orgStyles.switchInline}>
            <Switch checked={delegate} label={t('workspace.delegate')} onChange={setDelegate} />
          </div>
        </div>
        {invalid && (
          <div className={orgStyles.formSpanFull}>
            <Text role="alert">{t('workspace.invalidLimits')}</Text>
          </div>
        )}
        <div className={orgStyles.formSpanFull}>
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
        </div>
      </div>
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
        <Flexbox horizontal align="end" gap={8} wrap="wrap">
          <div className={orgStyles.mediumField}>
            <Select
              showSearch
              label={t('org.member')}
              options={eligible.map((row) => ({ label: row.name, value: row.id }))}
              value={member?.id ?? null}
              onChange={setMemberId}
            />
          </div>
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
        </Flexbox>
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
  const { t, i18n } = useTranslation('aico');
  const { search } = useLocation();
  const teamMembers = data.members.filter((row) => row.teamId === team.id);
  const admins = team.adminIds
    .map((id) => data.members.find((row) => row.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  const scopeParams = new URLSearchParams(search);
  scopeParams.set('teamId', team.id);
  const askBase = workspacePath(orgId, 'ai-manager', scopeParams.toString());
  const askPath = `${askBase}${askBase.includes('?') ? '&' : '?'}tool=summary`;
  const [tab, setTab] = useWorkspaceTab('teamTab', data.reportingEnabled ? 'report' : 'members');
  const tabs = [
    ...(data.reportingEnabled ? [{ key: 'report', label: t('org.tabs.overview') }] : []),
    { key: 'members', label: t('org.tabs.members') },
    ...(data.assistantsEnabled ? [{ key: 'assistants', label: t('workspace.assistants') }] : []),
    { key: 'settings', label: t('org.tabs.settings') },
  ];
  const active = tabs.some((row) => row.key === tab) ? tab : 'members';
  const back = data.manager || data.managedTeamIds.length > 1;
  return (
    <>
      {back && (
        <div>
          <Link to={workspacePath(orgId, 'teams', search)}>
            <Button
              icon={<Icon className={orgStyles.ltrIcon} icon={ArrowRightIcon} size={14} />}
              size="small"
              variant="ghost"
            >
              {t('org.tabs.teams')}
            </Button>
          </Link>
        </div>
      )}
      <Flexbox horizontal align="center" gap={8} justify="space-between" wrap="wrap">
        <Flexbox horizontal align="center" gap={8} wrap="wrap">
          <Text strong as="h2" className={orgStyles.h2}>
            {team.name}
          </Text>
          {team.teamType && <Tag size="small">{team.teamType}</Tag>}
          <Text className={orgStyles.hint}>
            {admins.length
              ? admins.join(i18n.language.startsWith('fa') ? '، ' : ', ')
              : t('workspace.noAdmins')}
            {' · '}
            {t('workspace.membersCount', { count: teamMembers.length })}
          </Text>
        </Flexbox>
        <Flexbox horizontal align="center" gap={8} wrap="wrap">
          {destinations(data)['ai-manager'] && (
            <Link to={askPath}>
              <Button icon={SparklesIcon}>{t('workspace.analyze')}</Button>
            </Link>
          )}
          <Link to={invitePath(orgId, scopeParams.toString())}>
            <Button icon={UserPlusIcon}>{t('org.invite.title')}</Button>
          </Link>
        </Flexbox>
      </Flexbox>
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
      <div className={orgStyles.switchInline}>
        <Switch disabled checked={team.delegate} label={t('workspace.delegate')} />
      </div>
    </Panel>
  );
};
