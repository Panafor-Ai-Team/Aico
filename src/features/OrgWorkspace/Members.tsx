import { Checkbox, Flexbox, Text } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';

import { OrgReport } from '@/features/OrgReporting';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';

import { Action, creditSummary, Directory, Failure, Panel } from './Controls';
import { Invitations } from './Invitations';
import { MemberEdit } from './MemberEdit';
import { creditUnit, formatCredit, localDate, workspacePath } from './policy';
import { Requests } from './Requests';
import type { Member, WorkspaceProps } from './types';
import { useWorkspaceTab, WorkspaceTabs } from './WorkspaceTabs';

const roleKey = (role: string) =>
  role === 'owner' ? 'workspace.owner' : role === 'admin' ? 'org.role.admin' : 'org.role.member';

type MembersProps = WorkspaceProps & { teamId?: string };

const ActiveMembers = ({ teamId, ...props }: MembersProps) => {
  const { t, i18n } = useTranslation('aico');
  const { search } = useLocation();
  const { data, orgId } = props;
  const unit = creditUnit(data.role);
  const [selected, setSelected] = useState<string[]>([]);
  const members = data.members.filter(
    (row) =>
      (!teamId || row.teamId === teamId) &&
      (data.manager || (row.teamId && data.managedTeamIds.includes(row.teamId))),
  );
  const selection = members.filter((row) => selected.includes(row.id));
  const teamNames = new Map(data.teams.map((team) => [team.id, team.name]));
  return (
    <>
      {data.manager && data.fundingEnabled && selection.length > 0 && (
        <MemberEdit
          key={selection.map((row) => row.id + '-' + row.generation).join(',')}
          {...props}
          selection={selection}
          onApplied={() => setSelected([])}
        />
      )}
      {data.manager && !data.fundingEnabled && <Text>{t('workspace.paused')}</Text>}
      <Panel title={t('org.membersTitle') + ' · ' + members.length}>
        <Directory
          empty={t('workspace.emptyMembers')}
          rows={members}
          render={(member) => (
            <Flexbox horizontal align="center" gap={12} justify="space-between" wrap="wrap">
              <Flexbox horizontal align="center" gap={12}>
                {data.manager && data.fundingEnabled && (
                  <Checkbox
                    aria-label={member.name}
                    checked={selected.includes(member.id)}
                    disabled={selected.length >= 100 && !selected.includes(member.id)}
                    onChange={(checked) =>
                      setSelected((previous) =>
                        checked
                          ? [...previous, member.id]
                          : previous.filter((id) => id !== member.id),
                      )
                    }
                  />
                )}
                <Flexbox gap={4} style={{ minWidth: 0 }}>
                  <Link to={workspacePath(orgId, 'members', search, member.id)}>{member.name}</Link>
                  <Text type="secondary">
                    {t(roleKey(member.role))} ·{' '}
                    {(member.teamId && teamNames.get(member.teamId)) || t('org.unspecifiedTeam')}
                  </Text>
                </Flexbox>
              </Flexbox>
              {member.spent === null ? (
                <Text>
                  {t('org.stat.allocated')} · {creditSummary(member.amount, i18n.language, unit)}
                </Text>
              ) : (
                <Text>
                  {t('org.columns.used')} · {creditSummary(member.spent, i18n.language, unit)} /{' '}
                  {creditSummary(member.amount, i18n.language, unit)}
                </Text>
              )}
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
      </Panel>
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
  return (
    <Panel title={t('workspace.assistants')}>
      {history.error ? (
        <Failure retry={history.mutate} />
      ) : !history.data ? (
        <Text>{t('org.loading')}</Text>
      ) : (
        <Directory
          empty={t('workspace.noAssignments')}
          rows={history.data}
          render={(row) => (
            <Text>
              {row.name} · {localDate(new Date(row.createdAt).toISOString(), i18n.language)} ·{' '}
              {row.revokedAt
                ? localDate(new Date(row.revokedAt).toISOString(), i18n.language)
                : t('org.renewalStatus.active')}
            </Text>
          )}
        />
      )}
    </Panel>
  );
};

export const MemberDetail = (props: DetailProps) => {
  const { data, member, orgId, refresh } = props;
  const unit = creditUnit(data.role);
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
  return (
    <>
      <Link to={membersPath}>{t('org.tabs.members')}</Link>
      <Panel title={member.name}>
        <Text>
          {t(roleKey(member.role))} ·{' '}
          {team ? (
            <Link to={workspacePath(orgId, 'teams', search, team.id)}>{team.name}</Link>
          ) : (
            t('org.unspecifiedTeam')
          )}
        </Text>
        <Flexbox horizontal gap={16} wrap="wrap">
          <Text strong>
            {period ? t(`org.period.${period}`) : t('org.columns.limit')} ·{' '}
            {formatCredit(member.amount, i18n.language, unit)}
          </Text>
          {member.spent !== null && (
            <Text>
              {t('org.columns.used')} · {formatCredit(member.spent, i18n.language, unit)}
            </Text>
          )}
          {member.held !== null && (
            <Text>
              {t('workspace.held')} · {formatCredit(member.held, i18n.language, unit)}
            </Text>
          )}
        </Flexbox>
        {member.base !== null && (
          <Flexbox horizontal gap={12} wrap="wrap">
            <Text>
              {t('workspace.base')} · {formatCredit(member.base, i18n.language, unit)}
            </Text>
            <Text>
              {t('workspace.temporary')} · {formatCredit(member.temporary, i18n.language, unit)}
            </Text>
            {member.prepaid > 0 && (
              <Text>
                {t('workspace.prepaid')} · {formatCredit(member.prepaid, i18n.language, unit)}
              </Text>
            )}
          </Flexbox>
        )}
        {member.renewal && (
          <Text>{t('org.quotaRenewal', { time: localDate(member.renewal, i18n.language) })}</Text>
        )}
      </Panel>
      {data.role === 'owner' && member.id !== data.id && member.role !== 'owner' && (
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
        <MemberEdit key={member.generation} {...props} selection={[member]} />
      )}
      {data.reportingEnabled && (
        <OrgReport memberId={member.id} orgId={orgId} zone={data.zone ?? undefined} />
      )}
      <Panel title={t('workspace.requests')}>
        <Requests {...props} memberId={member.id} />
      </Panel>
      {data.manager && (
        <Panel title={t('workspace.cycles')}>
          <Directory
            empty={t('workspace.noCycles')}
            render={(row) => (
              <Flexbox gap={8}>
                {row.endsAt && <Text strong>{localDate(row.endsAt, i18n.language)}</Text>}
                <Flexbox horizontal gap={16} wrap="wrap">
                  <Text>
                    {t('org.stat.allocated')} · {formatCredit(row.funded, i18n.language, unit)}
                  </Text>
                  <Text>
                    {t('org.stat.used')} · {formatCredit(row.spent, i18n.language, unit)}
                  </Text>
                  <Text>
                    {t('workspace.held')} · {formatCredit(row.held, i18n.language, unit)}
                  </Text>
                  <Text>
                    {t('workspace.refund')} · {formatCredit(row.refund, i18n.language, unit)}
                  </Text>
                </Flexbox>
              </Flexbox>
            )}
            rows={data.cycles
              .filter((row) => row.orgMemberId === member.id)
              .map((row) => ({ ...row, id: String(row.epoch) }))}
          />
        </Panel>
      )}
      {data.manager && data.assistantsEnabled && <AssistantHistory {...props} />}
      {removable && (
        <Panel title={t('org.danger.title')}>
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
