import {
  Block,
  Empty,
  Flexbox,
  Icon,
  Input,
  SearchBar,
  Select,
  Switch,
  Table,
  Tag,
  Text,
} from '@lobehub/ui';
import { Surface } from '@lobehub/ui/dashboard';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { CheckIcon, HistoryIcon, MinusIcon, ShieldCheckIcon, UserCogIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';

import { lambdaClient } from '@/libs/trpc/client';

import { Action, Panel, Person } from './Controls';
import { formatCredit, invitePath, localDate, workspacePath } from './policy';
import { refreshMembership } from './refreshMembership';
import { orgStyles } from './styles';
import type { WorkspaceProps } from './types';
import { useOrgDisplayUnit } from './unit';
import { useWorkspaceTab, WorkspaceTabs } from './WorkspaceTabs';

const General = ({ data, orgId, orgName, refresh }: WorkspaceProps) => {
  const { t } = useTranslation('aico');
  const [notice, setNotice] = useState(data.notice ?? '');
  const [zone, setZone] = useState(data.zone ?? 'Asia/Tehran');
  const [alerts, setAlerts] = useState(data.alerts);
  const zones = Array.from(new Set([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')]));
  return (
    <Panel title={orgName}>
      <div className={orgStyles.formGrid}>
        <Select
          showSearch
          label={t('workspace.zone')}
          options={zones.map((value) => ({ label: value, value }))}
          value={zone}
          onChange={setZone}
        />
        <Input
          label={t('workspace.noticeVersion')}
          maxLength={80}
          value={notice}
          onChange={(event) => setNotice(event.target.value)}
        />
      </div>
      <Block padding={14} variant="filled">
        <Flexbox horizontal align="start" gap={10}>
          <Icon
            color={cssVar.colorSuccess}
            icon={ShieldCheckIcon}
            size={18}
            style={{ flex: 'none', marginTop: 2 }}
          />
          <Text fontSize={13}>{t('workspace.privacyHint')}</Text>
        </Flexbox>
      </Block>
      <Text type="secondary">{t('workspace.alertHint')}</Text>
      <div className={orgStyles.switchGroup}>
        {(['weekly', 'monthly', 'balance'] as const).map((key) => (
          <Switch
            checked={alerts[key]}
            key={key}
            label={t(`workspace.alert.${key}`)}
            onChange={(value) => setAlerts({ ...alerts, [key]: value })}
          />
        ))}
      </div>
      <Action
        primary
        disabled={!notice.trim()}
        refresh={refresh}
        success={t('workspace.saved')}
        action={() =>
          lambdaClient.organization.updateWorkspaceSettings.mutate({
            orgId,
            zone,
            notice: notice.trim(),
            alerts,
          })
        }
      >
        {t('workspace.saveSettings')}
      </Action>
    </Panel>
  );
};

const OwnerActions = ({ orgName, orgId, refresh, data }: WorkspaceProps) => {
  const { unit } = useOrgDisplayUnit();
  const [name, setName] = useState('');
  const [id, setId] = useState<string>();
  const { t, i18n } = useTranslation('aico');
  const navigate = useNavigate();
  const candidates = data.members.filter((member) => member.id !== data.id);
  const target = candidates.find((member) => member.id === id);
  return (
    <Panel
      className={orgStyles.dangerCard}
      title={<span className={orgStyles.dangerTitle}>{t('org.danger.title')}</span>}
    >
      {candidates.length > 0 && (
        <Flexbox horizontal align="end" gap={8} wrap="wrap">
          <div className={orgStyles.mediumField}>
            <Select
              showSearch
              label={t('workspace.transfer')}
              options={candidates.map((member) => ({ label: member.name, value: member.id }))}
              value={id}
              onChange={setId}
            />
          </div>
          {target && (
            <Action
              danger
              confirmation={t('workspace.transferHint', { name: target.name, org: orgName })}
              refresh={refresh}
              success={t('workspace.transferred')}
              action={() =>
                lambdaClient.organization.transferOwnership.mutate({
                  orgId,
                  memberId: target.id,
                  generation: target.generation,
                  confirm: true,
                })
              }
            >
              {t('workspace.transfer')}
            </Action>
          )}
        </Flexbox>
      )}
      <Text strong>{t('org.danger.delete')}</Text>
      <Text>{t('org.danger.warning')}</Text>
      {data.wallet !== null && (
        <Text>
          {t('org.danger.balanceLost')} {formatCredit(data.wallet, i18n.language, unit)}
        </Text>
      )}
      <div className={orgStyles.mediumField}>
        <Input
          label={t('org.danger.confirmLabel')}
          placeholder={orgName}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <Action
        danger
        confirmation={t('org.danger.warning')}
        disabled={!name || name !== orgName}
        success={t('org.danger.deleted')}
        action={() =>
          lambdaClient.organization.deleteOrganization.mutate({ orgId, confirmName: name })
        }
        onSaved={() => {
          void refreshMembership(orgId).then(() => navigate('/org', { replace: true }));
        }}
      >
        {t('org.danger.delete')}
      </Action>
    </Panel>
  );
};

interface MatrixRow {
  key: string;
  labelKey: string;
  member: boolean;
  orgAdmin: boolean;
  owner: boolean;
  teamAdmin: boolean;
}

const ROLE_MATRIX: MatrixRow[] = [
  {
    key: 'wallet',
    labelKey: 'workspace.matrix.wallet',
    owner: true,
    orgAdmin: true,
    teamAdmin: false,
    member: false,
  },
  {
    key: 'allTeams',
    labelKey: 'workspace.matrix.allTeams',
    owner: true,
    orgAdmin: true,
    teamAdmin: false,
    member: false,
  },
  {
    key: 'ownTeam',
    labelKey: 'workspace.matrix.ownTeam',
    owner: true,
    orgAdmin: true,
    teamAdmin: true,
    member: false,
  },
  {
    key: 'moveTeam',
    labelKey: 'workspace.matrix.moveTeam',
    owner: true,
    orgAdmin: true,
    teamAdmin: false,
    member: false,
  },
  {
    key: 'roles',
    labelKey: 'workspace.matrix.roles',
    owner: true,
    orgAdmin: true,
    teamAdmin: false,
    member: false,
  },
  {
    key: 'assistants',
    labelKey: 'workspace.matrix.assistants',
    owner: true,
    orgAdmin: true,
    teamAdmin: true,
    member: false,
  },
  {
    key: 'settings',
    labelKey: 'workspace.matrix.settings',
    owner: true,
    orgAdmin: true,
    teamAdmin: false,
    member: false,
  },
  {
    key: 'ownership',
    labelKey: 'workspace.matrix.ownership',
    owner: true,
    orgAdmin: false,
    teamAdmin: false,
    member: false,
  },
];

const RolesTab = ({ data, orgId, refresh }: WorkspaceProps) => {
  const { t } = useTranslation('aico');
  const [promoteId, setPromoteId] = useState<string>();
  const orgAdmins = data.members.filter((m) => m.role === 'owner' || m.role === 'admin');
  const promotable = data.members.filter((m) => m.role === 'member' && m.id !== data.id);
  const candidate = promotable.find((m) => m.id === promoteId);
  const teamAdmins = data.members.filter((m) =>
    data.teams.some((team) => team.adminIds.includes(m.id)),
  );
  const mark = (allowed: boolean) => (
    <Icon
      color={allowed ? cssVar.colorSuccess : cssVar.colorTextTertiary}
      icon={allowed ? CheckIcon : MinusIcon}
      size={16}
    />
  );

  return (
    <>
      <Panel description={t('workspace.orgAdminsHint')} title={t('workspace.orgAdminsTitle')}>
        <div className={orgStyles.dividedList}>
          {orgAdmins.map((member) => (
            <div className={orgStyles.dividedRow} key={member.id}>
              <Person name={member.name} to={workspacePath(orgId, 'members', '', member.id)} />
              <Flexbox horizontal align="center" gap={8} wrap="wrap">
                <Tag size="small" variant="filled">
                  {t(member.role === 'owner' ? 'workspace.owner' : 'org.role.admin')}
                </Tag>
                {/* §3.1: Both Owner & Org Admin can demote Org Admins, never Owner or self. */}
                {data.manager && member.role === 'admin' && member.id !== data.id && (
                  <Action
                    danger
                    confirmation={t('workspace.demoteHint', { name: member.name })}
                    refresh={refresh}
                    size="small"
                    success={t('workspace.saved')}
                    action={() =>
                      lambdaClient.organization.setWorkspaceRole.mutate({
                        orgId,
                        memberId: member.id,
                        generation: member.generation,
                        role: 'member',
                        confirm: true,
                      })
                    }
                  >
                    {t('workspace.demote')}
                  </Action>
                )}
              </Flexbox>
            </div>
          ))}
        </div>
        {data.manager && promotable.length > 0 && (
          <Flexbox horizontal align="end" gap={8} wrap="wrap">
            <div className={orgStyles.mediumField}>
              <Select
                showSearch
                label={t('workspace.promote')}
                options={promotable.map((m) => ({ label: m.name, value: m.id }))}
                value={candidate?.id ?? null}
                onChange={setPromoteId}
              />
            </div>
            {candidate && (
              <Action
                primary
                confirmation={t('workspace.promoteHint', { name: candidate.name })}
                refresh={refresh}
                success={t('workspace.saved')}
                action={() =>
                  lambdaClient.organization.setWorkspaceRole.mutate({
                    orgId,
                    memberId: candidate.id,
                    generation: candidate.generation,
                    role: 'admin',
                    confirm: true,
                  })
                }
                onSaved={() => setPromoteId(undefined)}
              >
                {t('workspace.promote')}
              </Action>
            )}
          </Flexbox>
        )}
      </Panel>

      <Panel
        bleed
        description={t('workspace.adminsHint')}
        title={t('workspace.admins')}
        extra={
          <Flexbox horizontal gap={12}>
            <Link to={workspacePath(orgId, 'teams', '')}>{t('org.tabs.teams')}</Link>
            <Link to={invitePath(orgId, '')}>{t('org.invite.title')}</Link>
          </Flexbox>
        }
      >
        <Table
          className={orgStyles.table}
          dataSource={teamAdmins}
          locale={{ emptyText: <Empty icon={UserCogIcon} title={t('workspace.noAdmins')} /> }}
          pagination={{ hideOnSinglePage: true, pageSize: 8, showSizeChanger: false }}
          rowKey="id"
          scroll={{ x: 520 }}
          size="small"
          columns={[
            {
              key: 'member',
              title: t('org.member'),
              width: 220,
              render: (_, member) => (
                <Person name={member.name} to={workspacePath(orgId, 'members', '', member.id)} />
              ),
            },
            {
              key: 'teams',
              title: t('org.tabs.teams'),
              render: (_, member) => (
                <Flexbox horizontal gap={6} wrap="wrap">
                  {data.teams
                    .filter((team) => team.adminIds.includes(member.id))
                    .map((team) => (
                      <Link key={team.id} to={workspacePath(orgId, 'teams', '', team.id)}>
                        <Tag color="blue" size="small">
                          {team.name}
                        </Tag>
                      </Link>
                    ))}
                </Flexbox>
              ),
            },
          ]}
        />
      </Panel>

      <Panel bleed title={t('workspace.matrix.title')}>
        <Table<MatrixRow>
          className={orgStyles.table}
          dataSource={ROLE_MATRIX}
          pagination={false}
          rowKey="key"
          scroll={{ x: 520 }}
          size="small"
          columns={[
            {
              key: 'capability',
              title: '',
              render: (_, row) => <Text>{t(row.labelKey as 'workspace.roles')}</Text>,
            },
            {
              align: 'center',
              key: 'owner',
              title: t('workspace.owner'),
              render: (_, row) => mark(row.owner),
            },
            {
              align: 'center',
              key: 'orgAdmin',
              title: t('org.role.admin'),
              render: (_, row) => mark(row.orgAdmin),
            },
            {
              align: 'center',
              key: 'teamAdmin',
              title: t('workspace.role.teamAdmin'),
              render: (_, row) => mark(row.teamAdmin),
            },
            {
              align: 'center',
              key: 'member',
              title: t('org.role.member'),
              render: (_, row) => mark(row.member),
            },
          ]}
        />
      </Panel>
    </>
  );
};

type AuditGroup = 'all' | 'roles' | 'budgets' | 'requests' | 'members' | 'settings';

const groupOfAction = (action: string): Exclude<AuditGroup, 'all'> => {
  if (['appoint', 'revoke', 'role.admin', 'role.member', 'transfer'].includes(action))
    return 'roles';
  if (['grant', 'self-grant', 'limits'].includes(action)) return 'budgets';
  if (['request', 'approved', 'rejected', 'cancelled', 'escalated'].includes(action))
    return 'requests';
  if (['accept', 'remove'].includes(action)) return 'members';
  return 'settings';
};

export const Settings = (props: WorkspaceProps) => {
  const { t, i18n } = useTranslation('aico');
  const { data, orgId } = props;
  const [tab, setTab] = useWorkspaceTab('settingsTab', 'general');
  const [auditGroup, setAuditGroup] = useState<AuditGroup>('all');
  const [auditQuery, setAuditQuery] = useState('');

  const actions = {
    'accept': 'invite.accepted',
    'appoint': 'workspace.appoint',
    'approved': 'workspace.status.approved',
    'cancelled': 'workspace.status.cancelled',
    'escalated': 'workspace.status.escalated',
    'grant': 'org.allocateSubmit',
    'limits': 'workspace.limits',
    'rejected': 'workspace.status.rejected',
    'remove': 'workspace.removed',
    'request': 'workspace.requests',
    'revoke': 'workspace.revokeAdmin',
    'role.admin': 'workspace.promote',
    'role.member': 'workspace.demote',
    'self-grant': 'workspace.selfGrant',
    'settings': 'org.tabs.settings',
    'transfer': 'workspace.transferred',
  } as const;
  const eventName = (action: string) =>
    Object.hasOwn(actions, action) ? t(actions[action as keyof typeof actions]) : action;
  const names = new Map(
    [...data.members, ...data.teams, { id: orgId, name: props.orgName }].map((row) => [
      row.id,
      row.name,
    ]),
  );

  const tabs = [
    { key: 'general', label: t('workspace.settingsTab.general') },
    { key: 'roles', label: t('workspace.roles') },
    { key: 'audit', label: t('workspace.activity') },
  ];
  const active = tabs.some((item) => item.key === tab) ? tab : 'general';
  const auditText = auditQuery.trim().toLowerCase();
  const filteredAudit = data.audit.filter((event) => {
    if (auditGroup !== 'all' && groupOfAction(event.action) !== auditGroup) return false;
    if (!auditText) return true;
    return [
      eventName(event.action),
      event.action,
      event.actorId,
      event.targetId,
      names.get(event.actorId),
      names.get(event.targetId),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(auditText);
  });

  return (
    <>
      <WorkspaceTabs activeKey={active} items={tabs} onChange={setTab} />
      {active === 'general' && (
        <>
          <General {...props} />
          {data.role === 'owner' && <OwnerActions {...props} />}
        </>
      )}
      {active === 'roles' && <RolesTab {...props} />}
      {active === 'audit' && (
        <Flexbox gap={12}>
          <Flexbox horizontal align="center" gap={8} wrap="wrap">
            <div className={orgStyles.searchField}>
              <SearchBar
                allowClear
                aria-label={t('workspace.search')}
                placeholder={t('workspace.search')}
                value={auditQuery}
                onInputChange={setAuditQuery}
              />
            </div>
            <Select
              aria-label={t('org.columns.type')}
              style={{ width: 176 }}
              value={auditGroup}
              options={(
                ['all', 'roles', 'budgets', 'requests', 'members', 'settings'] as const
              ).map((group) => ({
                label: t(`workspace.auditGroup.${group}`),
                value: group,
              }))}
              onChange={(value) => setAuditGroup((value as AuditGroup) ?? 'all')}
            />
          </Flexbox>
          <Surface bleed className={orgStyles.surface}>
            <Table
              className={orgStyles.table}
              dataSource={filteredAudit}
              pagination={{ hideOnSinglePage: true, pageSize: 12, showSizeChanger: false }}
              rowKey="id"
              scroll={{ x: 760 }}
              size="small"
              columns={[
                {
                  key: 'date',
                  title: t('wallet.columns.date'),
                  width: 156,
                  render: (_, event) => (
                    <Text fontSize={12} type="secondary">
                      {localDate(event.createdAt, i18n.language)}
                    </Text>
                  ),
                },
                {
                  key: 'event',
                  title: t('workspace.event'),
                  render: (_, event) => <Text strong>{eventName(event.action)}</Text>,
                },
                {
                  key: 'actor',
                  title: t('workspace.actor'),
                  width: 180,
                  render: (_, event) => (
                    <Person name={names.get(event.actorId) ?? event.actorId} size={22} />
                  ),
                },
                {
                  key: 'target',
                  title: t('workspace.target'),
                  width: 180,
                  render: (_, event) => (
                    <Text type="secondary">{names.get(event.targetId) ?? event.targetId}</Text>
                  ),
                },
                {
                  key: 'group',
                  title: t('org.columns.type'),
                  width: 112,
                  render: (_, event) => (
                    <Tag color={event.action === 'remove' ? 'red' : undefined} size="small">
                      {t(`workspace.auditGroup.${groupOfAction(event.action)}`)}
                    </Tag>
                  ),
                },
              ]}
              locale={{
                emptyText: (
                  <Empty
                    icon={HistoryIcon}
                    title={auditQuery ? t('workspace.noMatches') : t('workspace.emptyInbox')}
                  />
                ),
              }}
            />
          </Surface>
        </Flexbox>
      )}
    </>
  );
};
