import { Flexbox, Input, Select, Text } from '@lobehub/ui';
import { CalendarDaysIcon, UsersIcon } from 'lucide-react';
import { createContext, type ReactNode, use } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import { useReportRange } from '@/features/OrgReporting/DateRange';
import { localDay } from '@/features/OrgReporting/dates';
import { ReportBody, useUsageReport } from '@/features/OrgReporting/ReportView';
import type { ReportQuery } from '@/services/orgReporting';

import { type CreditUnit, type Section, workspacePath } from './policy';
import { orgStyles } from './styles';
import type { Workspace } from './types';
import { WorkspaceSummary } from './WorkspaceSummary';

const ReportContext = createContext<{
  query: ReportQuery;
  result: ReturnType<typeof useUsageReport>;
} | null>(null);

export function OverviewReport({ unit }: { unit: CreditUnit }) {
  const report = use(ReportContext);
  return report ? <ReportBody {...report} unit={unit} /> : null;
}

function WithReport({
  children,
  data,
  query,
}: {
  children: ReactNode;
  data: Workspace;
  query: ReportQuery;
}) {
  const result = useUsageReport(query);
  return (
    <ReportContext value={{ query, result }}>
      <WorkspaceSummary
        data={data}
        orgId={query.orgId}
        report={result.error ? undefined : result.data}
        teamId={query.teamId}
      />
      {children}
    </ReportContext>
  );
}

export function WorkspaceReport({
  children,
  data,
  orgId,
  section,
}: {
  children: ReactNode;
  data: Workspace;
  orgId: string;
  section: Section;
}) {
  const range = useReportRange(data.zone);
  const { t, i18n } = useTranslation('orgReporting');
  const { t: aico } = useTranslation('aico');
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { teamId: detail, memberId } = useParams();
  const teams = data.teams.filter((team) => data.manager || data.managedTeamIds.includes(team.id));
  const teamId = detail || params.get('teamId') || undefined;
  const { from, to, presets, select, valid, showCustom, setShowCustom } = range;
  const preset = presets.find((item) => item.from === from && item.to === to);
  const custom = showCustom || !preset;
  const allowed = !teamId || teams.some((team) => team.id === teamId);
  return (
    <>
      {section !== 'ai-manager' && (
        <Flexbox horizontal align="center" gap={8} wrap="wrap">
          {data.reportingEnabled && (
            <>
              <Select
                aria-label={t('manager.range')}
                prefix={CalendarDaysIcon}
                style={{ width: 164 }}
                value={custom ? 'custom' : preset.preset}
                options={[
                  ...presets.map((item) => ({
                    label: t(`date.${item.preset}`),
                    value: item.preset,
                  })),
                  { label: t('manager.customRange'), value: 'custom' },
                ]}
                onChange={(value) => {
                  const item = presets.find((entry) => entry.preset === value);
                  setShowCustom(!item);
                  if (item) select(item.from, item.to);
                }}
              />
              {custom && (
                <>
                  <Input
                    aria-label={t('date.from')}
                    dir="ltr"
                    style={{ width: 156 }}
                    type="date"
                    value={from}
                    onChange={(event) => select(event.target.value, to)}
                  />
                  <Input
                    aria-label={t('date.to')}
                    dir="ltr"
                    style={{ width: 156 }}
                    type="date"
                    value={to}
                    onChange={(event) => select(from, event.target.value)}
                  />
                </>
              )}
            </>
          )}
          {(teams.length > 1 || (data.manager && teams.length === 1)) && (
            <Select
              showSearch
              aria-label={aico('org.team')}
              prefix={UsersIcon}
              style={{ width: 196 }}
              value={teamId ?? '*'}
              options={[
                { label: aico('workspace.allTeams'), value: '*' },
                ...teams.map((team) => ({ label: team.name, value: team.id })),
              ]}
              onChange={(value) => {
                const next = new URLSearchParams(params);
                const id = value && value !== '*' ? String(value) : undefined;
                if (id) next.set('teamId', id);
                else next.delete('teamId');
                next.delete('assistantId');
                if (detail || memberId)
                  navigate(workspacePath(orgId, section, next.toString(), detail ? id : undefined));
                else setParams(next);
              }}
            />
          )}
          {data.reportingEnabled &&
            (valid ? (
              <span className={orgStyles.hint}>
                {localDay(from, i18n.language)} – {localDay(to, i18n.language)}
              </span>
            ) : (
              <Text role="alert" type="danger">
                {t('date.invalid')}
              </Text>
            ))}
        </Flexbox>
      )}
      {allowed && data.reportingEnabled && valid ? (
        <WithReport data={data} query={{ orgId, from, to, teamId }}>
          {children}
        </WithReport>
      ) : (
        <>
          {allowed && <WorkspaceSummary data={data} orgId={orgId} teamId={teamId} />}
          {children}
        </>
      )}
    </>
  );
}
