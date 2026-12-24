import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Flexbox,
  Icon,
  SearchBar,
  Table,
  Tag,
  Text,
} from '@lobehub/ui';
import { Surface } from '@lobehub/ui/dashboard';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import {
  ArrowRightIcon,
  BotIcon,
  HistoryIcon,
  ShieldCheckIcon,
  SparklesIcon,
  UsersRoundIcon,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';

import { OrgReport } from '@/features/OrgReporting';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';

import {
  Action,
  BudgetBar,
  CompanionCredit,
  creditSummary,
  Directory,
  DualCredit,
  Failure,
  Panel,
  Person,
  PersonAvatar,
} from './Controls';
import { Invitations } from './Invitations';
import { MemberEdit } from './MemberEdit';
import { destinations, formatCredit, localDate, workspacePath } from './policy';
import { Requests } from './Requests';
import { orgStyles } from './styles';
import type { Member, WorkspaceProps } from './types';
import { useOrgDisplayUnit } from './unit';
import { useWorkspaceTab, WorkspaceTabs } from './WorkspaceTabs';

const roleKey = (role: string) =>
  role === 'owner' ? 'workspace.owner' : role === 'admin' ? 'org.role.admin' : 'org.role.member';

type MembersProps = WorkspaceProps & { teamId?: string };

const ActiveMembers = ({ teamId, ...props }: MembersProps) => {
  const { t, i18n } = useTranslation('aico');
  const { search } = useLocation();
  const navigate = useNavigate();
  const mobile = useIsMobile();
  const { data, orgId } = props;
  const { unit } = useOrgDisplayUnit();
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const members = data.members.filter(
    (row) =>
      (!teamId || row.teamId === teamId) &&
      (data.manager || (row.teamId && data.managedTeamIds.includes(row.teamId))),
  );
  const selection = members.filter((row) => selected.includes(row.id));
  const teamNames = new Map(data.teams.map((team) => [team.id, team.name]));
  const filtered = members.filter((member) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [member.name, member.teamId && teamNames.get(member.teamId), t(roleKey(member.role))]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  const toggleSelect = (memberId: string, checked: boolean) =>
    setSelected((previous) =>
      checked ? [...previous, memberId] : previous.filter((id) => id !== memberId),
    );

  return (
    <>
      {data.manager && data.fundingEnabled && selection.length > 0 && (
        <MemberEdit
          key={`${selection.map((row) => row.id + '-' + row.generation).join(',')}:${unit}`}
          {...props}
          selection={selection}
          onApplied={() => setSelected([])}
        />
      )}
      {data.manager && !data.fundingEnabled && <Text>{t('workspace.paused')}</Text>}
      {!mobile && (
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
          <Text fontSize={12} type="secondary">
            {t('workspace.membersCount', { count: filtered.length })}
          </Text>
        </Flexbox>
      )}
      <Surface bleed className={orgStyles.surface}>
        {mobile ? (
          <Flexbox gap={12} padding={16}>
            <Directory
              empty={t('workspace.emptyMembers')}
              rows={members}
              render={(member) => (
                <Flexbox gap={8}>
                  <Flexbox horizontal align="center" gap={12} justify="space-between" wrap="wrap">
                    <Flexbox horizontal align="center" gap={10}>
                      {data.manager && data.fundingEnabled && (
                        <Checkbox
                          aria-label={member.name}
                          checked={selected.includes(member.id)}
                          disabled={selected.length >= 100 && !selected.includes(member.id)}
                          onChange={(checked) => toggleSelect(member.id, Boolean(checked))}
                        />
                      )}
                      <Person
                        name={member.name}
                        to={workspacePath(orgId, 'members', search, member.id)}
                        note={`${t(roleKey(member.role))} · ${
                          (member.teamId && teamNames.get(member.teamId)) ||
                          t('org.unspecifiedTeam')
                        }`}
                      />
                    </Flexbox>
                  </Flexbox>
                  <BudgetBar limit={member.amount} unit={unit} used={member.spent} />
                </Flexbox>
              )}
              search={(member) =>
                [
                  member.name,
                  member.teamId && teamNames.get(member.teamId),
                  t(roleKey(member.role)),
                ].join(' ')
              }
            />
          </Flexbox>
        ) : (
          <Table<Member>
            className={orgStyles.table}
            dataSource={filtered}
            pagination={{ hideOnSinglePage: true, pageSize: 12, showSizeChanger: false }}
            rowKey="id"
            scroll={{ x: 760 }}
            size="small"
            columns={[
              ...(data.manager && data.fundingEnabled
                ? [
                    {
                      key: 'select',
                      title: '',
                      width: 44,
                      render: (_: unknown, member: Member) => (
                        <span onClick={(event) => event.stopPropagation()}>
                          <Checkbox
                            aria-label={member.name}
                            checked={selected.includes(member.id)}
                            disabled={selected.length >= 100 && !selected.includes(member.id)}
                            onChange={(checked) => toggleSelect(member.id, Boolean(checked))}
                          />
                        </span>
                      ),
                    },
                  ]
                : []),
              {
                key: 'member',
                title: t('org.member'),
                sorter: (a, b) => a.name.localeCompare(b.name),
                render: (_, member) => (
                  <Person
                    name={member.name}
                    to={workspacePath(orgId, 'members', search, member.id)}
                  />
                ),
              },
              {
                key: 'team',
                title: t('org.team'),
                render: (_, member) => (
                  <Text type="secondary">
                    {(member.teamId && teamNames.get(member.teamId)) || t('org.unspecifiedTeam')}
                  </Text>
                ),
              },
              {
                key: 'role',
                title: t('org.columns.role'),
                render: (_, member) => (
                  <Flexbox horizontal gap={4} wrap="wrap">
                    <Tag size="small" variant={member.role === 'member' ? 'borderless' : 'filled'}>
                      {t(roleKey(member.role))}
                    </Tag>
                    {member.teamAdmin && (
                      <Tag color="blue" size="small">
                        {t('workspace.role.teamAdmin')}
                      </Tag>
                    )}
                  </Flexbox>
                ),
              },
              {
                key: 'budget',
                title: t('org.columns.limit'),
                sorter: (a, b) => a.amount - b.amount,
                width: 220,
                render: (_, member) => (
                  <BudgetBar showCompanion limit={member.amount} unit={unit} used={member.spent} />
                ),
              },
              {
                key: 'renewal',
                title: t('workspace.renewal'),
                render: (_, member) => (
                  <Text fontSize={12} type="secondary">
                    {member.renewal ? localDate(member.renewal, i18n.language) : '—'}
                  </Text>
                ),
              },
            ]}
            locale={{
              emptyText: (
                <Empty
                  icon={UsersRoundIcon}
                  title={query ? t('workspace.noMatches') : t('workspace.emptyMembers')}
                />
              ),
            }}
            onRow={(member) => ({
              onClick: () => navigate(workspacePath(orgId, 'members', search, member.id)),
              style: { cursor: 'pointer' },
            })}
          />
        )}
      </Surface>
    </>
  );
};

export const Members = (props: MembersProps) => {
  const { t } = useTranslation('aico');
  const [requested, select] = useWorkspaceTab('membersTab', 'active');
  const tab =
    requested === 'invite' || (requested === 'pending' && props.data.manager)
      ? requested
      : 'active';
  return (
    <>
      <WorkspaceTabs
        activeKey={tab}
        items={[
          { key: 'active', label: t('org.membersTitle') },
          ...(props.data.manager ? [{ key: 'pending', label: t('org.pendingInvites') }] : []),
          { key: 'invite', label: t('org.invite.title') },
        ]}
        onChange={select}
      />
      {tab === 'active' ? <ActiveMembers {...props} /> : <Invitations {...props} tab={tab} />}
    </>
  );
};

type DetailProps = WorkspaceProps & { member: Member };

const AssistantHistory = ({ data, orgId, member }: DetailProps) => {
  const { t, i18n } = useTranslation('aico');
  const history = useClientDataSWR(
    ['org-member-assistants', orgId, data.id, data.generation, member.id, member.generation],
    () => lambdaClient.organization.memberAssistantHistory.query({ orgId, memberId: member.id }),
    { keepPreviousData: false },
  );
  if (history.error) {
    return (
      <Panel title={t('workspace.assistants')}>
        <Failure retry={history.mutate} />
      </Panel>
    );
  }
  if (!history.data) {
    return (
      <Panel title={t('workspace.assistants')}>
        <Text type="secondary">{t('org.loading')}</Text>
      </Panel>
    );
  }
  return (
    <Panel bleed title={t('workspace.assistants')}>
      <Table
        className={orgStyles.table}
        dataSource={history.data}
        locale={{ emptyText: <Empty icon={BotIcon} title={t('workspace.noAssignments')} /> }}
        pagination={{ hideOnSinglePage: true, pageSize: 8, showSizeChanger: false }}
        rowKey="id"
        scroll={{ x: 520 }}
        size="small"
        columns={[
          {
            key: 'name',
            title: t('workspace.assistants'),
            render: (_, row) => (
              <Flexbox horizontal align="center" gap={8}>
                <Icon color={cssVar.colorTextTertiary} icon={BotIcon} size={15} />
                <Text strong>{row.name}</Text>
              </Flexbox>
            ),
          },
          {
            key: 'assigned',
            title: t('wallet.columns.date'),
            width: 170,
            render: (_, row) => (
              <Text fontSize={12} type="secondary">
                {localDate(new Date(row.createdAt).toISOString(), i18n.language)}
              </Text>
            ),
          },
          {
            key: 'status',
            title: t('org.columns.status'),
            width: 180,
            render: (_, row) =>
              row.revokedAt ? (
                <Text fontSize={12} type="secondary">
                  {localDate(new Date(row.revokedAt).toISOString(), i18n.language)}
                </Text>
              ) : (
                <Tag color="green" size="small">
                  {t('org.renewalStatus.active')}
                </Tag>
              ),
          },
        ]}
      />
    </Panel>
  );
};

export const MemberDetail = (props: DetailProps) => {
  const { data, member, orgId, refresh } = props;
  const { unit } = useOrgDisplayUnit();
  const { t, i18n } = useTranslation('aico');
  const { search } = useLocation();
  const navigate = useNavigate();
  const team = data.teams.find((row) => row.id === member.teamId);
  const period = (['monthly', 'weekly', 'daily', 'total'] as const).find(
    (value) => value === member.period,
  );
  const removable =
    member.id !== data.id &&
    member.role !== 'owner' &&
    (data.manager || (member.role === 'member' && !member.teamAdmin));
  const membersPath = workspacePath(orgId, 'members', search);
  const askParams = new URLSearchParams(search);
  askParams.delete('teamId');
  if (member.teamId) askParams.set('teamId', member.teamId);
  const askBase = workspacePath(orgId, 'ai-manager', askParams.toString());
  const askPath = `${askBase}${askBase.includes('?') ? '&' : '?'}tool=summary`;

  const kpiCards: {
    companion?: ReactNode;
    key: string;
    label: string;
    value: ReactNode;
  }[] = [
    {
      companion: <CompanionCredit micro={member.amount} unit={unit} />,
      key: 'limit',
      label: period ? t(`org.period.${period}`) : t('org.columns.limit'),
      value: creditSummary(member.amount, i18n.language, unit, 22),
    },
    ...(member.spent !== null
      ? [
          {
            companion: <CompanionCredit micro={member.spent} unit={unit} />,
            key: 'used',
            label: t('org.columns.used'),
            value: creditSummary(member.spent, i18n.language, unit, 22),
          },
          {
            companion: (
              <CompanionCredit micro={Math.max(0, member.amount - member.spent)} unit={unit} />
            ),
            key: 'remaining',
            label: t('workspace.remaining'),
            value: creditSummary(
              Math.max(0, member.amount - member.spent),
              i18n.language,
              unit,
              22,
            ),
          },
        ]
      : []),
    ...(member.held !== null
      ? [
          {
            companion: <CompanionCredit micro={member.held} unit={unit} />,
            key: 'held',
            label: t('workspace.held'),
            value: creditSummary(member.held, i18n.language, unit, 22),
          },
        ]
      : []),
  ];

  const memberCycles = data.cycles
    .filter((row) => row.orgMemberId === member.id)
    .map((row) => ({ ...row, id: String(row.epoch) }));

  return (
    <>
      <div>
        <Link to={membersPath}>
          <Button
            icon={<Icon className={orgStyles.ltrIcon} icon={ArrowRightIcon} size={14} />}
            size="small"
            variant="ghost"
          >
            {t('org.tabs.members')}
          </Button>
        </Link>
      </div>
      <Panel
        extra={
          <Flexbox horizontal align="center" gap={6} wrap="wrap">
            {team ? (
              <Link to={workspacePath(orgId, 'teams', search, team.id)}>
                <Tag size="small">{team.name}</Tag>
              </Link>
            ) : (
              <Tag size="small">{t('org.unspecifiedTeam')}</Tag>
            )}
            <Tag size="small" variant={member.role === 'member' ? 'borderless' : 'filled'}>
              {t(roleKey(member.role))}
            </Tag>
            {member.teamAdmin && (
              <Tag color="blue" size="small">
                {t('workspace.role.teamAdmin')}
              </Tag>
            )}
            {destinations(data)['ai-manager'] && (
              <Link to={askPath}>
                <Button icon={SparklesIcon} size="small" variant="primary">
                  {t('workspace.analyze')}
                </Button>
              </Link>
            )}
          </Flexbox>
        }
        title={
          <span style={{ alignItems: 'center', display: 'inline-flex', gap: 12 }}>
            <PersonAvatar name={member.name} size={44} />
            <span>{member.name}</span>
          </span>
        }
      >
        <div className={orgStyles.kpiGridAuto}>
          {kpiCards.map((card) => (
            <div className={orgStyles.kpiCard} key={card.key}>
              <span className={orgStyles.kpiLabel}>{card.label}</span>
              <span className={orgStyles.kpiValue}>{card.value}</span>
              {card.companion && <span className={orgStyles.kpiCompanion}>{card.companion}</span>}
            </div>
          ))}
        </div>
        <div style={{ maxWidth: 420 }}>
          <BudgetBar limit={member.amount} unit={unit} used={member.spent} />
        </div>
        {member.base !== null && (
          <Flexbox horizontal gap={16} wrap="wrap">
            <Text fontSize={13} type="secondary">
              {t('workspace.base')}:{' '}
              <Text strong>{formatCredit(member.base, i18n.language, unit)}</Text>
            </Text>
            <Text fontSize={13} type="secondary">
              {t('workspace.temporary')}:{' '}
              <Text strong>{formatCredit(member.temporary, i18n.language, unit)}</Text>
            </Text>
            {member.prepaid > 0 && (
              <Text fontSize={13} type="secondary">
                {t('workspace.prepaid')}:{' '}
                <Text strong>{formatCredit(member.prepaid, i18n.language, unit)}</Text>
              </Text>
            )}
          </Flexbox>
        )}
        {member.renewal && (
          <Text fontSize={12} type="secondary">
            {t('org.quotaRenewal', { time: localDate(member.renewal, i18n.language) })}
          </Text>
        )}
      </Panel>
      <Alert
        description={t('workspace.privacyHint')}
        icon={ShieldCheckIcon}
        title={t('workspace.privacy')}
        type="secondary"
      />
      {/* §3.1: Both Owner and Org Admin can promote/demote Org Admins (never Owner or self). */}
      {data.manager && member.id !== data.id && member.role !== 'owner' && (
        <Panel title={t('org.columns.role')}>
          <Action
            refresh={refresh}
            success={t('workspace.saved')}
            action={() =>
              lambdaClient.organization.setWorkspaceRole.mutate({
                orgId,
                memberId: member.id,
                generation: member.generation,
                role: member.role === 'admin' ? 'member' : 'admin',
                confirm: true,
              })
            }
            confirmation={t(
              member.role === 'admin' ? 'workspace.demoteHint' : 'workspace.promoteHint',
              { name: member.name },
            )}
          >
            {t(member.role === 'admin' ? 'workspace.demote' : 'workspace.promote')}
          </Action>
        </Panel>
      )}
      {data.manager && data.fundingEnabled && (
        <MemberEdit key={`${member.generation}:${unit}`} {...props} selection={[member]} />
      )}
      {data.reportingEnabled && (
        <OrgReport memberId={member.id} orgId={orgId} unit={unit} zone={data.zone ?? undefined} />
      )}
      <Panel title={t('workspace.requests')}>
        <Requests {...props} memberId={member.id} />
      </Panel>
      {data.manager && (
        <Panel bleed title={t('workspace.cycles')}>
          <Table
            className={orgStyles.table}
            dataSource={memberCycles}
            locale={{ emptyText: <Empty icon={HistoryIcon} title={t('workspace.noCycles')} /> }}
            pagination={{ hideOnSinglePage: true, pageSize: 8, showSizeChanger: false }}
            rowKey="id"
            scroll={{ x: 640 }}
            size="small"
            columns={[
              {
                key: 'date',
                title: t('wallet.columns.date'),
                width: 160,
                render: (_, row) => (
                  <Text fontSize={12} type="secondary">
                    {row.endsAt ? localDate(row.endsAt, i18n.language) : '—'}
                  </Text>
                ),
              },
              {
                key: 'funded',
                title: t('org.stat.allocated'),
                render: (_, row) => <DualCredit micro={row.funded} unit={unit} />,
              },
              {
                key: 'spent',
                title: t('org.stat.used'),
                render: (_, row) => <DualCredit micro={row.spent} unit={unit} />,
              },
              {
                key: 'held',
                title: t('workspace.held'),
                render: (_, row) => <DualCredit micro={row.held} unit={unit} />,
              },
              {
                key: 'refund',
                title: t('workspace.refund'),
                render: (_, row) => <DualCredit micro={row.refund} unit={unit} />,
              },
            ]}
          />
        </Panel>
      )}
      {data.manager && data.assistantsEnabled && <AssistantHistory {...props} />}
      {removable && (
        <Panel
          className={orgStyles.dangerCard}
          title={<span className={orgStyles.dangerTitle}>{t('org.danger.title')}</span>}
        >
          <Text>{t('workspace.removeHint', { name: member.name })}</Text>
          <Flexbox horizontal align="start" gap={12} wrap="wrap">
            {data.manager && member.amount > 0 && (
              <Action
                confirmation={t('org.reclaimConfirmContent', { email: member.name })}
                refresh={refresh}
                action={() =>
                  lambdaClient.organization.revokeMemberBudget.mutate({
                    grant: member.grant,
                    orgId,
                    orgMemberId: member.id,
                  })
                }
              >
                {t('org.reclaim')}
              </Action>
            )}
            <Action
              danger
              confirmation={t('workspace.removeHint', { name: member.name })}
              refresh={refresh}
              success={t('workspace.removed')}
              action={() =>
                lambdaClient.organization.removeWorkspaceMember.mutate({
                  orgId,
                  memberId: member.id,
                  generation: member.generation,
                  confirm: true,
                })
              }
              onSaved={() => navigate(membersPath, { replace: true })}
            >
              {t('org.remove')}
            </Action>
          </Flexbox>
        </Panel>
      )}
    </>
  );
};
