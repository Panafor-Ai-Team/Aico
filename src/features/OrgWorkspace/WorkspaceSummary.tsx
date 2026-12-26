import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import type { ReportResult } from '@/services/orgReporting';

import { CompanionCredit, creditSummary } from './Controls';
import { workspacePath } from './policy';
import { orgStyles } from './styles';
import type { Workspace } from './types';
import { useOrgDisplayUnit } from './unit';

export function WorkspaceSummary({
  orgId,
  data,
  teamId,
  report,
}: {
  orgId: string;
  data: Workspace;
  teamId?: string;
  report?: ReportResult;
}) {
  const { unit } = useOrgDisplayUnit();
  const [params] = useSearchParams();
  const { t, i18n } = useTranslation('aico');
  const { t: tReport } = useTranslation('orgReporting');
  const teams = data.teams.filter((team) => data.manager || data.managedTeamIds.includes(team.id));
  const scopedTeams = teams.filter((team) => !teamId || team.id === teamId);
  const scopedMembers = data.members.filter(
    (member) =>
      (!teamId || member.teamId === teamId) &&
      (data.manager || (member.teamId && data.managedTeamIds.includes(member.teamId))),
  );
  const allocatedMicro = scopedMembers.reduce((sum, row) => sum + row.amount, 0);
  const hasAllSpend = scopedMembers.every((row) => row.spent !== null);
  const usedMicro = data.reportingEnabled
    ? (report?.micro ?? null)
    : hasAllSpend
      ? scopedMembers.reduce((sum, row) => sum + (row.spent ?? 0), 0)
      : null;
  const usedRatio =
    allocatedMicro > 0 && usedMicro !== null ? Number(usedMicro) / allocatedMicro : 0;

  const cappedTeams = scopedTeams.filter((team) => team.cap !== null);
  const teamCapRemaining =
    cappedTeams.length > 0
      ? cappedTeams.reduce((sum, team) => sum + Math.max(0, (team.cap ?? 0) - team.committed), 0)
      : null;

  const fundedMembersCount = scopedMembers.filter((row) => row.amount > 0).length;
  const activeMembersCount = scopedMembers.filter((row) => (row.spent ?? 0) > 0).length;

  const renderCompanionCredit = (micro: number | string) => (
    <CompanionCredit micro={micro} unit={unit} />
  );

  const kpiCards: {
    companion?: ReactNode;
    key: string;
    label: string;
    meta?: ReactNode;
    value: ReactNode;
  }[] = [
    data.manager && !teamId && data.wallet !== null
      ? {
          companion: renderCompanionCredit(data.wallet),
          key: 'unallocated',
          label: t('org.stat.unallocated'),
          meta: t('org.walletTitle'),
          value: creditSummary(data.wallet, i18n.language, unit, 17),
        }
      : {
          companion:
            teamCapRemaining === null ? undefined : renderCompanionCredit(teamCapRemaining),
          key: 'capacity',
          label: t('workspace.capacity'),
          meta: t('workspace.teamsCount', { count: scopedTeams.length }),
          value:
            teamCapRemaining === null
              ? t('workspace.unlimited')
              : creditSummary(teamCapRemaining, i18n.language, unit, 17),
        },
    {
      companion: renderCompanionCredit(allocatedMicro),
      key: 'allocated',
      label: t('org.stat.allocated'),
      meta: t('workspace.kpi.fundedMembers', {
        count: fundedMembersCount.toLocaleString(i18n.language),
      }),
      value: creditSummary(allocatedMicro, i18n.language, unit, 17),
    },
    {
      companion: usedMicro === null ? undefined : renderCompanionCredit(usedMicro),
      key: 'used',
      label: t('org.stat.used'),
      meta: report
        ? tReport('usage.requests', { value: report.requests.toLocaleString(i18n.language) })
        : usedMicro !== null && allocatedMicro > 0
          ? t('workspace.kpi.ofCycleBudget', {
              percent: usedRatio.toLocaleString(i18n.language, { style: 'percent' }),
            })
          : undefined,
      value: usedMicro === null ? '—' : creditSummary(usedMicro, i18n.language, unit, 17),
    },
    {
      companion: report
        ? tReport('usage.roster', report.roster)
        : hasAllSpend
          ? t('workspace.kpi.activeMembers', {
              count: activeMembersCount.toLocaleString(i18n.language),
            })
          : t('workspace.kpi.fundedMembers', {
              count: fundedMembersCount.toLocaleString(i18n.language),
            }),
      key: 'members',
      label: t('org.stat.members'),
      meta: (
        <>
          {t('workspace.teamsCount', { count: scopedTeams.length })} ·{' '}
          <Link to={workspacePath(orgId, 'members', params.toString())}>
            {t('org.tabs.members')}
          </Link>
        </>
      ),
      value: scopedMembers.length.toLocaleString(i18n.language),
    },
  ];

  return (
    <div className={orgStyles.kpiGrid}>
      {kpiCards.map((card) => (
        <div className={orgStyles.kpiCard} key={card.key}>
          <span className={orgStyles.kpiLabel}>{card.label}</span>
          <span className={orgStyles.kpiValue}>{card.value}</span>
          {card.companion && <span className={orgStyles.kpiCompanion}>{card.companion}</span>}
          {card.meta && <span className={orgStyles.kpiMeta}>{card.meta}</span>}
        </div>
      ))}
    </div>
  );
}
