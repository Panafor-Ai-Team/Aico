import { BarChart } from '@lobehub/charts';
import { Button, Flexbox, Text } from '@lobehub/ui';
import { useTranslation } from 'react-i18next';

import { SkeletonBar } from '@/components/Skeleton';
import { Action, Directory, Failure, Panel } from '@/features/OrgWorkspace/Controls';
import { compactCredit, formatCredit, localDate } from '@/features/OrgWorkspace/policy';
import {
  type ManagerTool,
  orgReportingService as service,
  type ReportQuery,
  type ReportResult,
} from '@/services/orgReporting';

import { trendPoints } from './credit';
import { DateRange, type ReportProps } from './DateRange';
import { localDay } from './dates';
import { ReportPreferences } from './ReportPreferences';
import { useFetchReport } from './useFetchReport';

const Trend = ({ report }: { report: ReportResult }) => {
  const { t, i18n } = useTranslation('orgReporting');
  const label = t(report.displayUnit === 'usd' ? 'usage.billedUsd' : 'usage.billed');
  const points = trendPoints(report.daily, label, i18n.language);
  return (
    <>
      <Text strong>{t('usage.trend')}</Text>
      {/* The chart anchors Y ticks by their right edge. An inherited RTL
          direction pushes the labels outside the SVG. Keep localized digits. */}
      {points && (
        <div dir="ltr">
          <BarChart
            allowDecimals={false}
            categories={[label]}
            data={points}
            height={184}
            index="date"
            showLegend={false}
            startEndOnly={points.length > 10}
            valueFormatter={(value) => compactCredit(value, i18n.language, report.displayUnit)}
          />
        </div>
      )}
      <details open={!points || undefined}>
        <summary>{t('usage.details')}</summary>
        <Directory
          empty={t('usage.empty')}
          rows={report.daily.map((row) => ({ ...row, id: row.day }))}
          render={(row) => (
            <Flexbox horizontal gap={12} justify="space-between" wrap="wrap">
              <Text>{localDay(row.day, i18n.language)}</Text>
              <Text>{t('usage.requests', { value: row.requests })}</Text>
              <Text strong>{formatCredit(row.micro, i18n.language, report.displayUnit)}</Text>
            </Flexbox>
          )}
        />
      </details>
    </>
  );
};

const Topics = ({ report }: { report: ReportResult }) => {
  const { t, i18n } = useTranslation('orgReporting');
  return (
    <>
      <Text strong>{t('usage.topics')}</Text>
      {report.withheld && <Text type="secondary">{t(`privacy.${report.withheld}`)}</Text>}
      {report.breakdown.map((item) => (
        <Flexbox horizontal gap={12} justify="space-between" key={item.category} wrap="wrap">
          <Text>{t(`category.${item.category}`)}</Text>
          <Text>{t('usage.requests', { value: item.requests })}</Text>
          <Text>
            {formatCredit(item.micro, i18n.language, report.displayUnit)}{' '}
            {item.spendPercent !== null &&
              ' · ' + item.spendPercent.toLocaleString(i18n.language) + '%'}
          </Text>
        </Flexbox>
      ))}
    </>
  );
};

export const ReportView = ({
  query,
  tool,
  citation,
  answerId,
}: {
  query: ReportQuery;
  tool?: ManagerTool;
  citation?: string;
  answerId?: string;
}) => {
  const { t, i18n } = useTranslation('orgReporting');
  const {
    error,
    data: r,
    revalidate,
    isValidating,
  } = useFetchReport('usage', service.report, { ...query, answerId });
  if (error) return <Failure retry={revalidate} />;
  if (!r) return <SkeletonBar height={80} width={220} />;
  const empty = !r.daily.length;
  const money = (micro: string) => formatCredit(micro, i18n.language, r.displayUnit);
  return (
    <>
      {citation && citation !== r.revision && <Text role="status">{t('manager.changed')}</Text>}
      {!empty && (
        <Flexbox horizontal align="center" gap={16} wrap="wrap">
          <Flexbox gap={4}>
            <Text type="secondary">
              {t(r.displayUnit === 'usd' ? 'usage.billedUsd' : 'usage.billed')}
            </Text>
            <Text strong fontSize={24}>
              {money(r.micro)}
            </Text>
          </Flexbox>
          <Text>{t('usage.requests', { value: r.requests.toLocaleString(i18n.language) })}</Text>
          {r.unresolved > 0 && <Text>{t('usage.unresolved', { value: r.unresolved })}</Text>}
          {r.estimates > 0 && (
            <Text>{t('usage.estimated', { amount: money(r.estimated), value: r.estimates })}</Text>
          )}
        </Flexbox>
      )}
      {(!tool || tool === 'members') && !query.memberId && (
        <Text>{t('usage.roster', r.roster)}</Text>
      )}
      {empty && (
        <Text role="status" type="secondary">
          {t('usage.empty')}
        </Text>
      )}
      {!empty && (!tool || tool === 'trend') && <Trend report={r} />}
      {!empty && (!tool || tool === 'topics') && <Topics report={r} />}
      {!empty && (!tool || tool === 'assistants') && (
        <Text type="secondary">
          {r.assistantRequests === null
            ? t('privacy.assistants')
            : t('usage.assistants', { value: r.assistantRequests })}
        </Text>
      )}
      <Flexbox horizontal align="center" gap={12} wrap="wrap">
        <Text type="secondary">
          {t('usage.source', {
            time: localDate(r.asOf, i18n.language),
            version: r.zoneVersions.join(', ') || r.zoneVersion,
          })}{' '}
          · <bdi>{r.revision.slice(0, 12)}</bdi>
        </Text>
        <Button loading={isValidating} type="text" onClick={() => void revalidate()}>
          {t('usage.refresh')}
        </Button>
        {r.canExport &&
          !tool &&
          (['pdf', 'xlsx'] as const).map((format) => (
            <Action action={() => service.download(query, r.revision, format)} key={format}>
              {t(`usage.${format}`)}
            </Action>
          ))}
      </Flexbox>
      {r.canExport && !tool && !query.teamId && !query.memberId && (
        <ReportPreferences orgId={query.orgId} unit={r.displayUnit} />
      )}
    </>
  );
};

export const OrgReport = (scope: ReportProps) => {
  const { t, ready } = useTranslation('orgReporting');
  if (!ready) return <SkeletonBar height={80} width={220} />;
  return (
    <Panel title={t('usage.title')}>
      <DateRange scope={scope}>{(query) => <ReportView query={query} />}</DateRange>
    </Panel>
  );
};
