import { Button, Flexbox, Select, Text } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { OrgReport } from '@/features/OrgReporting';

import { creditSummary, Directory, Panel } from './Controls';
import {
  creditUnit,
  destinations,
  invitePath,
  localDate,
  openRequest,
  reportLink,
  teamFilterProps,
  workspacePath,
} from './policy';
import type { WorkspaceProps } from './types';

const noticeKinds = [
  'request',
  'approved',
  'cancelled',
  'rejected',
  'escalated',
  'unfunded',
  'removed',
  'assigned',
  'reportWeekly',
  'reportMonthly',
  'reportBalance',
] as const;

export const Inbox = ({ data, orgId }: Pick<WorkspaceProps, 'data' | 'orgId'>) => {
  const { t, i18n } = useTranslation('aico');
  return (
    <Directory
      empty={t('workspace.emptyInbox')}
      rows={data.notices}
      render={(notice) => {
        const kind = noticeKinds.find((key) => notice.kind === key);
        const target =
          data.manager && data.reportingEnabled && reportLink(orgId, notice.kind, notice.reportEnd);
        const label = kind ? t(`workspace.notice.${kind}`) : t('workspace.activity');
        return (
          <Flexbox horizontal gap={8} justify="space-between" wrap="wrap">
            {target ? <Link to={target}>{label}</Link> : <Text>{label}</Text>}
            <Text type="secondary">{localDate(notice.createdAt, i18n.language)}</Text>
          </Flexbox>
        );
      }}
    />
  );
};

export const Overview = ({ teamId, ...props }: WorkspaceProps & { teamId?: string }) => {
  const { data, orgId, orgName } = props;
  const unit = creditUnit(data.role);
  const { t, i18n } = useTranslation('aico');
  const [params, setParams] = useSearchParams();
  const storageKey = 'org-setup:' + orgId + ':' + data.id;
  const [setup, setSetup] = useState(() => {
    try {
      return !localStorage.getItem(storageKey);
    } catch {
      return true;
    }
  });
  const teams = data.teams.filter((team) => data.manager || data.managedTeamIds.includes(team.id));
  const pending = data.requests.filter(
    (row) =>
      (data.manager || row.orgMemberId !== data.id) &&
      openRequest(row) &&
      (!teamId || teamId === row.teamId),
  );
  const link = (
    section: 'finance' | 'ai-manager' | 'teams' | 'members' | 'assistants',
    id?: string,
  ) => workspacePath(orgId, section, params.toString(), id);
  return (
    <>
      <Flexbox horizontal align="center" gap={12} justify="space-between" wrap="wrap">
        <Text strong as="h1" fontSize={20} style={{ margin: 0 }}>
          {orgName}
        </Text>
        {teams.length > 1 && (
          <Select
            showSearch
            label={t('org.team')}
            {...teamFilterProps(teams, t('workspace.allTeams'), teamId)}
            onChange={(value) => {
              const next = new URLSearchParams(params);
              if (value) next.set('teamId', value);
              else next.delete('teamId');
              setParams(next);
            }}
          />
        )}
        {destinations(data)['ai-manager'] && (
          <Link to={link('ai-manager')}>{t('workspace.ai')}</Link>
        )}
      </Flexbox>
      {data.manager && setup && (
        <Panel title={t('workspace.setup')}>
          <Flexbox horizontal align="center" gap={16} wrap="wrap">
            <Link to={link('teams')}>{t('org.teamCreate')}</Link>
            <Link to={invitePath(orgId, params.toString())}>{t('org.invite.title')}</Link>
            {data.assistantsEnabled && (
              <Link to={link('assistants')}>{t('workspace.assistants')}</Link>
            )}
            <Button
              type="text"
              onClick={() => {
                setSetup(false);
                try {
                  localStorage.setItem(storageKey, '1');
                } catch {
                  /* Storage can be unavailable in private mode. */
                }
              }}
            >
              {t('workspace.dismiss')}
            </Button>
          </Flexbox>
        </Panel>
      )}
      {data.reportingEnabled && (
        <OrgReport orgId={orgId} teamId={teamId} zone={data.zone ?? undefined} />
      )}
      <Panel title={t('workspace.capacity')}>
        {data.manager && data.wallet !== null && (
          <Text strong>
            {t('org.stat.unallocated')} · {creditSummary(data.wallet, i18n.language, unit)}
          </Text>
        )}
        <Directory
          empty={t('org.teamsHint')}
          rows={teams.filter((team) => !teamId || team.id === teamId)}
          render={(team) => (
            <Flexbox horizontal gap={8} justify="space-between" wrap="wrap">
              <Link to={link('teams', team.id)}>{team.name}</Link>
              <Text>
                {team.cap === null
                  ? t('workspace.unlimited')
                  : creditSummary(team.cap - team.committed, i18n.language, unit)}
              </Text>
            </Flexbox>
          )}
        />
      </Panel>
      <Panel title={t('workspace.inbox')}>
        <Link to={link('finance')}>{t('workspace.pending', { count: pending.length })}</Link>
        <Inbox data={data} orgId={orgId} />
      </Panel>
    </>
  );
};
