import { Flexbox, Input, Select, Switch, Text } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';

import { lambdaClient } from '@/libs/trpc/client';

import { Action, Directory, Panel } from './Controls';
import { creditUnit, formatCredit, invitePath, localDate, workspacePath } from './policy';
import { refreshMembership } from './refreshMembership';
import type { WorkspaceProps } from './types';

const General = ({ data, orgId, orgName, refresh }: WorkspaceProps) => {
  const { t } = useTranslation('aico');
  const [notice, setNotice] = useState(data.notice ?? '');
  const [zone, setZone] = useState(data.zone ?? 'Asia/Tehran');
  const [alerts, setAlerts] = useState(data.alerts);
  const zones = Array.from(new Set([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')]));
  return (
    <Panel title={orgName}>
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
      <Text>{t('workspace.privacyHint')}</Text>
      <Text type="secondary">{t('workspace.alertHint')}</Text>
      {(['weekly', 'monthly', 'balance'] as const).map((key) => (
        <Switch
          checked={alerts[key]}
          key={key}
          label={t(`workspace.alert.${key}`)}
          onChange={(value) => setAlerts({ ...alerts, [key]: value })}
        />
      ))}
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
  const unit = creditUnit(data.role);
  const [name, setName] = useState('');
  const [id, setId] = useState<string>();
  const { t, i18n } = useTranslation('aico');
  const navigate = useNavigate();
  const candidates = data.members.filter((member) => member.id !== data.id);
  const target = candidates.find((member) => member.id === id);
  return (
    <Panel title={t('org.danger.title')}>
      {candidates.length > 0 && (
        <>
          <Select
            showSearch
            label={t('workspace.transfer')}
            options={candidates.map((member) => ({ label: member.name, value: member.id }))}
            value={id}
            onChange={setId}
          />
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
        </>
      )}
      <Text strong>{t('org.danger.delete')}</Text>
      <Text>{t('org.danger.warning')}</Text>
      {data.wallet !== null && (
        <Text>
          {t('org.danger.balanceLost')} {formatCredit(data.wallet, i18n.language, unit)}
        </Text>
      )}
      <Input
        label={t('org.danger.confirmLabel')}
        placeholder={orgName}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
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

export const Settings = (props: WorkspaceProps) => {
  const { t, i18n } = useTranslation('aico');
  const { data, orgId } = props;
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
  return (
    <>
      <General {...props} />
      <Panel title={t('workspace.roles')}>
        <Directory
          empty={t('workspace.noAdmins')}
          search={(member) => member.name}
          render={(member) => (
            <Flexbox horizontal align="center" gap={12} wrap="wrap">
              <Link to={workspacePath(orgId, 'members', '', member.id)}>{member.name}</Link>
              {member.role !== 'member' && (
                <Text>{t(member.role === 'owner' ? 'workspace.owner' : 'org.role.admin')}</Text>
              )}
              {data.teams
                .filter((team) => team.adminIds.includes(member.id))
                .map((team) => (
                  <Link key={team.id} to={workspacePath(orgId, 'teams', '', team.id)}>
                    {team.name}
                  </Link>
                ))}
            </Flexbox>
          )}
          rows={data.members.filter(
            (member) =>
              member.role !== 'member' ||
              data.teams.some((team) => team.adminIds.includes(member.id)),
          )}
        />
        <Link to={workspacePath(orgId, 'teams', '')}>{t('workspace.admins')}</Link>
        <Link to={invitePath(orgId, '')}>{t('org.invite.title')}</Link>
      </Panel>
      <Panel title={t('workspace.activity')}>
        <Directory
          empty={t('workspace.emptyInbox')}
          rows={data.audit}
          render={(event) => (
            <Flexbox gap={4}>
              <Text strong>
                {eventName(event.action)} · {localDate(event.createdAt, i18n.language)}
              </Text>
              <Text type="secondary">
                {names.get(event.actorId) ?? event.actorId} ·{' '}
                {names.get(event.targetId) ?? event.targetId}
              </Text>
            </Flexbox>
          )}
          search={(event) =>
            [
              eventName(event.action),
              event.action,
              event.actorId,
              event.targetId,
              names.get(event.actorId),
              names.get(event.targetId),
            ].join(' ')
          }
        />
      </Panel>
      {data.role === 'owner' && <OwnerActions {...props} />}
    </>
  );
};
