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
import { Surface } from '@lobehub/ui/dashboard';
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
  CompanionCredit,
  creditSummary,
  DualCredit,
  Failure,
  Panel,
  PeriodInput,
  Person,
  PersonAvatar,
  PreviewRows,
} from './Controls';
import { Members } from './Members';
import {
  amountInput,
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

const teamMemberStats = (data: WorkspaceProps['data'], teamId: string) => {
  const members = data.members.filter((row) => row.teamId === teamId);
  const hasAllSpend = members.every((row) => row.spent !== null);
  const spent = hasAllSpend ? members.reduce((sum, row) => sum + (row.spent ?? 0), 0) : null;
  const active = hasAllSpend ? members.filter((row) => (row.spent ?? 0) > 0).length : null;
  const funded = members.filter((row) => row.amount > 0).length;
  return { active, count: members.length, funded, spent };
};

const Fact = ({ children, label }: { children: ReactNode; label: string }) => (
  <Flexbox gap={2} style={{ minWidth: 0 }}>
    <span className={orgStyles.hint}>{label}</span>
    <span style={{ fontSize: 13 }}>{children}</span>
  </Flexbox>
);

const TeamSummary = ({ team, data }: TeamProps) => {
  const { unit } = useOrgDisplayUnit();
  const { t, i18n } = useTranslation('aico');
  const stats = teamMemberStats(data, team.id);
  const ratio = stats.spent !== null && team.committed > 0 ? stats.spent / team.committed : 0;
  const remaining = team.cap === null ? null : Math.max(0, team.cap - team.committed);
  const cards: {
    companion?: ReactNode;
    key: string;
    label: string;
    meta?: ReactNode;
    value: ReactNode;
  }[] = [
    {
      companion:
        stats.active !== null
          ? t('workspace.kpi.activeMembers', {
              count: stats.active.toLocaleString(i18n.language),
            })
          : t('workspace.kpi.fundedMembers', {
              count: stats.funded.toLocaleString(i18n.language),
            }),
      key: 'members',
      label: t('org.stat.members'),
      meta:
        team.seats !== null
          ? `${t('workspace.seats')}: ${team.seats.toLocaleString(i18n.language)}`
          : undefined,
      value: (
        <>
          {stats.count.toLocaleString(i18n.language)}
          {team.seats !== null && (
            <span style={{ fontSize: 15, fontWeight: 500, opacity: 0.6 }}>
              {' / '}
              {team.seats.toLocaleString(i18n.language)}
            </span>
          )}
        </>
      ),
    },
    {
      companion: <CompanionCredit micro={team.committed} unit={unit} />,
      key: 'allocated',
      label: t('org.stat.allocated'),
      meta: t('workspace.kpi.fundedMembers', {
        count: stats.funded.toLocaleString(i18n.language),
      }),
      value: creditSummary(team.committed, i18n.language, unit, 22),
    },
    {
      companion:
        stats.spent === null ? undefined : <CompanionCredit micro={stats.spent} unit={unit} />,
      key: 'spent',
      label: t('workspace.teamSpend'),
      meta:
        stats.spent !== null && team.committed > 0
          ? t('workspace.kpi.ofCycleBudget', {
              percent: ratio.toLocaleString(i18n.language, { style: 'percent' }),
            })
          : undefined,
      value: stats.spent === null ? '—' : creditSummary(stats.spent, i18n.language, unit, 22),
    },
    {
      companion: remaining === null ? undefined : <CompanionCredit micro={remaining} unit={unit} />,
      key: 'capacity',
      label: t('workspace.capacity'),
      meta:
        team.cap !== null
          ? `${t(unit === 'usd' ? 'workspace.capUsd' : 'workspace.cap')}: ${formatCredit(team.cap, i18n.language, unit)}`
          : undefined,
      value:
        remaining === null
          ? t('workspace.unlimited')
          : creditSummary(remaining, i18n.language, unit, 22),
    },
  ];
  return (
    <div className={orgStyles.kpiGrid}>
      {cards.map((card) => (
        <div className={orgStyles.kpiCard} key={card.key}>
          <span className={orgStyles.kpiLabel}>{card.label}</span>
          <span className={orgStyles.kpiValue}>{card.value}</span>
          {card.companion && <span className={orgStyles.kpiCompanion}>{card.companion}</span>}
          {card.meta && <span className={orgStyles.kpiMeta}>{card.meta}</span>}
        </div>
      ))}
    </div>
  );
};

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
  const stats = teamMemberStats(data, team.id);
  const period = (['daily', 'weekly', 'monthly'] as const).find(
    (value) => value === team.defaultPeriod,
  );
  return (
    <Link className={orgStyles.cardLink} to={workspacePath(orgId, 'teams', search, team.id)}>
      <Block clickable gap={14} padding={16} style={{ height: '100%' }} variant="outlined">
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
            <Flexbox horizontal align="baseline" gap={8} wrap="wrap">
              <DualCredit micro={team.committed} unit={unit} />
              <Text className={orgStyles.hint}>· {t('workspace.unlimited')}</Text>
            </Flexbox>
          ) : (
            <BudgetBar showCompanion limit={team.cap} unit={unit} used={team.committed} />
          )}
        </Flexbox>
        <div className={orgStyles.factGrid}>
          <Fact label={t('org.stat.members')}>
            <Flexbox gap={2}>
              <Text fontSize={13}>
                {stats.count.toLocaleString(i18n.language)}
                {team.seats !== null && ' / ' + team.seats.toLocaleString(i18n.language)}
              </Text>
              {stats.active !== null && stats.count > 0 && (
                <Text fontSize={12} type="secondary">
                  {t('workspace.kpi.activeMembers', {
                    count: stats.active.toLocaleString(i18n.language),
                  })}
                </Text>
              )}
            </Flexbox>
          </Fact>
          <Fact label={t('workspace.teamSpend')}>
            {stats.spent === null ? (
              <Text type="secondary">—</Text>
            ) : (
              <DualCredit micro={stats.spent} unit={unit} />
            )}
          </Fact>
          {team.defaultAmount !== null && period && (
            <div className={orgStyles.factSpanFull}>
              <Fact
                label={t(unit === 'usd' ? 'workspace.defaultBudgetUsd' : 'workspace.defaultBudget')}
              >
                {formatCredit(team.defaultAmount, i18n.language, unit)} ·{' '}
                {t(`org.period.${period}`)}
              </Fact>
            </div>
          )}
        </div>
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
  const navigate = useNavigate();
  const names = new Map(data.members.map((row) => [row.id, row.name]));
  const statsByTeam = new Map(teams.map((team) => [team.id, teamMemberStats(data, team.id)]));
  const remaining = (team: Team) => (team.cap === null ? Infinity : team.cap - team.committed);
  return (
    <Surface bleed className={orgStyles.surface}>
      <Table<Team>
        className={orgStyles.table}
        dataSource={teams}
        pagination={{ hideOnSinglePage: true, pageSize: 12, showSizeChanger: false }}
        rowKey="id"
        scroll={{ x: 880 }}
        size="small"
        columns={[
          {
            key: 'name',
            title: t('org.teamName'),
            sorter: (a, b) => a.name.localeCompare(b.name),
            render: (_, team) => (
              <Flexbox gap={0}>
                <Link
                  style={{ color: 'inherit', fontWeight: 500 }}
                  to={workspacePath(orgId, 'teams', search, team.id)}
                  onClick={(event) => event.stopPropagation()}
                >
                  {team.name}
                </Link>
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
                <Flexbox horizontal align="center" gap={8} wrap="wrap">
                  {admins.map((name) => (
                    <span
                      key={name}
                      style={{ alignItems: 'center', display: 'inline-flex', gap: 6 }}
                    >
                      <PersonAvatar name={name} size={20} />
                      <Text fontSize={13}>{name}</Text>
                    </span>
                  ))}
                </Flexbox>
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
            sorter: (a, b) =>
              (statsByTeam.get(a.id)?.count ?? 0) - (statsByTeam.get(b.id)?.count ?? 0),
            render: (_, team) => {
              const stats = statsByTeam.get(team.id);
              return (
                <Flexbox gap={0}>
                  <Text>
                    {(stats?.count ?? 0).toLocaleString(i18n.language)}
                    {team.seats !== null && ' / ' + team.seats.toLocaleString(i18n.language)}
                  </Text>
                  {stats && stats.active !== null && stats.count > 0 && (
                    <Text fontSize={12} type="secondary">
                      {t('workspace.kpi.activeMembers', {
                        count: stats.active.toLocaleString(i18n.language),
                      })}
                    </Text>
                  )}
                </Flexbox>
              );
            },
          },
          {
            key: 'allocated',
            title: t('org.stat.allocated'),
            sorter: (a, b) => a.committed - b.committed,
            width: 210,
            render: (_, team) =>
              team.cap === null ? (
                <Flexbox gap={2}>
                  <DualCredit micro={team.committed} unit={unit} />
                  <Text fontSize={12} type="secondary">
                    {t('workspace.unlimited')}
                  </Text>
                </Flexbox>
              ) : (
                <BudgetBar showCompanion limit={team.cap} unit={unit} used={team.committed} />
              ),
          },
          {
            key: 'spend',
            title: t('workspace.teamSpend'),
            sorter: (a, b) =>
              (statsByTeam.get(a.id)?.spent ?? 0) - (statsByTeam.get(b.id)?.spent ?? 0),
            render: (_, team) => {
              const spent = statsByTeam.get(team.id)?.spent ?? null;
              return spent === null ? (
                <Text type="secondary">—</Text>
              ) : (
                <DualCredit micro={spent} unit={unit} />
              );
            },
          },
          {
            key: 'remaining',
            title: t('workspace.capacity'),
            sorter: (a, b) => remaining(a) - remaining(b),
            render: (_, team) =>
              team.cap === null ? (
                <Text type="secondary">{t('workspace.unlimited')}</Text>
              ) : (
                <DualCredit micro={Math.max(0, remaining(team))} unit={unit} />
              ),
          },
        ]}
        onRow={(team) => ({
          onClick: () => navigate(workspacePath(orgId, 'teams', search, team.id)),
          style: { cursor: 'pointer' },
        })}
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
  const currentAdmins = data.members.filter((row) => team.adminIds.includes(row.id));
  const eligible = data.members.filter(
    (row) => row.role === 'member' && !team.adminIds.includes(row.id),
  );
  const member = eligible.find((row) => row.id === memberId);
  return (
    <Panel description={t('workspace.adminsHint')} title={t('workspace.admins')}>
      {currentAdmins.length ? (
        <div className={orgStyles.dividedList}>
          {currentAdmins.map((admin) => (
            <div className={orgStyles.dividedRow} key={admin.id}>
              <Person name={admin.name} size={24} />
              <Action
                danger
                confirmation={t('workspace.revokeHint', { name: admin.name, team: team.name })}
                refresh={refresh}
                size="small"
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
            </div>
          ))}
        </div>
      ) : (
        <Text type="secondary">{t('workspace.noAdmins')}</Text>
      )}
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
  const rows = [
    ...(team.teamType
      ? [{ key: 'type', label: t('workspace.teamType'), value: team.teamType }]
      : []),
    {
      key: 'cap',
      label: t(unit === 'usd' ? 'workspace.capUsd' : 'workspace.cap'),
      value:
        team.cap === null ? t('workspace.unlimited') : formatCredit(team.cap, i18n.language, unit),
    },
    ...(team.seats !== null
      ? [
          {
            key: 'seats',
            label: t('workspace.seats'),
            value: team.seats.toLocaleString(i18n.language),
          },
        ]
      : []),
    ...(team.defaultAmount !== null && period
      ? [
          {
            key: 'default',
            label: t(unit === 'usd' ? 'workspace.defaultBudgetUsd' : 'workspace.defaultBudget'),
            value: `${formatCredit(team.defaultAmount, i18n.language, unit)} · ${t(`org.period.${period}`)}`,
          },
        ]
      : []),
  ];
  return (
    <Panel title={t('workspace.limits')}>
      <PreviewRows rows={rows} />
      <div className={orgStyles.switchInline}>
        <Switch disabled checked={team.delegate} label={t('workspace.delegate')} />
      </div>
    </Panel>
  );
};
