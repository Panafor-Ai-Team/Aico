import { BarChart } from '@lobehub/charts';
import { Button, Empty, Flexbox, Icon, Progress, Table, Text } from '@lobehub/ui';
import { Surface } from '@lobehub/ui/dashboard';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { BarChart3Icon, SparklesIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { SkeletonBar } from '@/components/Skeleton';
import { CATEGORY_ICON } from '@/features/OrgWorkspace/categoryIcons';
import {
  Action,
  creditSummary,
  Directory,
  DualCredit,
  Failure,
} from '@/features/OrgWorkspace/Controls';
import { compactCredit, type CreditUnit, localDate } from '@/features/OrgWorkspace/policy';
import { orgStyles } from '@/features/OrgWorkspace/styles';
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

const Trend = ({ report, unit }: { report: ReportResult; unit: CreditUnit }) => {
  const { t, i18n } = useTranslation('orgReporting');
  const label = t(unit === 'usd' ? 'usage.billedUsd' : 'usage.billed');
  const isFa = i18n.language.startsWith('fa');
  // Use a stable ASCII series key (`spend`) so Recharts CSS variables and
  // tooltip lookups never break on Persian text or parentheses.
  const rawPoints = trendPoints(report.daily, 'spend', i18n.language);
  const points = rawPoints ? (isFa ? [...rawPoints].reverse() : rawPoints) : null;

  return (
    <Surface
      className={orgStyles.surface}
      title={<span className={orgStyles.h2}>{t('usage.trend')}</span>}
    >
      <Flexbox gap={12}>
        {points && points.length > 0 && (
          <div dir="ltr" style={{ minHeight: 224, width: '100%' }}>
            <BarChart
              allowDecimals={false}
              categories={['spend']}
              colors={['#0091eb']}
              customCategories={{ spend: label }}
              data={points}
              height={220}
              index="date"
              showLegend={false}
              startEndOnly={points.length > 10}
              yAxisAlign={isFa ? 'right' : 'left'}
              yAxisWidth={unit === 'pi' ? 92 : 64}
              valueFormatter={(value) =>
                compactCredit(Math.round(Number(value)), i18n.language, unit)
              }
            />
          </div>
        )}
        <details open={!points || undefined}>
          <summary style={{ color: cssVar.colorTextSecondary, cursor: 'pointer', fontSize: 13 }}>
            {t('usage.details')}
          </summary>
          <Directory
            empty={t('usage.empty')}
            rows={report.daily.map((row) => ({ ...row, id: row.day }))}
            render={(row) => (
              <Flexbox horizontal align="center" gap={12} justify="space-between" wrap="wrap">
                <Text>{localDay(row.day, i18n.language)}</Text>
                <Text fontSize={12} type="secondary">
                  {t('usage.requests', { value: row.requests.toLocaleString(i18n.language) })}
                </Text>
                <Text strong>{creditSummary(row.micro, i18n.language, unit)}</Text>
              </Flexbox>
            )}
          />
        </details>
      </Flexbox>
    </Surface>
  );
};

type BreakdownRow = ReportResult['breakdown'][number];

const Topics = ({ report, unit }: { report: ReportResult; unit: CreditUnit }) => {
  const { t, i18n } = useTranslation('orgReporting');
  const { t: tAico } = useTranslation('aico');
  const sorted = [...report.breakdown].sort((a, b) =>
    BigInt(b.micro) > BigInt(a.micro) ? 1 : BigInt(b.micro) < BigInt(a.micro) ? -1 : 0,
  );

  return (
    <Surface
      bleed
      className={orgStyles.surface}
      title={<span className={orgStyles.h2}>{t('usage.topics')}</span>}
      description={
        report.withheld ? (
          <span className={orgStyles.hint}>{t(`privacy.${report.withheld}`)}</span>
        ) : undefined
      }
    >
      <Table<BreakdownRow>
        className={orgStyles.table}
        dataSource={sorted}
        locale={{ emptyText: <Empty icon={BarChart3Icon} title={t('usage.empty')} /> }}
        pagination={false}
        rowKey="category"
        scroll={{ x: 560 }}
        size="small"
        columns={[
          {
            key: 'category',
            title: tAico('workspace.workCategoryCol'),
            render: (_, item) => {
              const CatIcon = CATEGORY_ICON[item.category] ?? SparklesIcon;
              return (
                <Flexbox horizontal align="center" gap={8}>
                  <Icon color={cssVar.colorTextTertiary} icon={CatIcon} size={16} />
                  <Text strong>{t(`category.${item.category}`)}</Text>
                </Flexbox>
              );
            },
          },
          {
            key: 'spend',
            title: tAico('org.columns.used'),
            render: (_, item) => <DualCredit micro={item.micro} unit={unit} />,
          },
          {
            key: 'share',
            title: tAico('workspace.shareOfSpend'),
            width: 190,
            render: (_, item) =>
              item.spendPercent === null ? (
                <Text type="secondary">—</Text>
              ) : (
                <Flexbox horizontal align="center" gap={8}>
                  <Text strong fontSize={12} style={{ minWidth: 40 }}>
                    {(item.spendPercent / 100).toLocaleString(i18n.language, {
                      maximumFractionDigits: 1,
                      style: 'percent',
                    })}
                  </Text>
                  <Flexbox flex={1}>
                    <Progress
                      aria-label={t(`category.${item.category}`)}
                      percent={Math.min(100, item.spendPercent)}
                      showInfo={false}
                      size="small"
                      strokeColor="#0091eb"
                    />
                  </Flexbox>
                </Flexbox>
              ),
          },
          {
            align: 'end',
            key: 'requests',
            title: tAico('workspace.requestsCount'),
            render: (_, item) => (
              <Text type="secondary">{item.requests.toLocaleString(i18n.language)}</Text>
            ),
          },
        ]}
      />
    </Surface>
  );
};

export function useUsageReport(query: ReportQuery, answerId?: string) {
  return useFetchReport('usage', service.report, { ...query, answerId });
}

export const ReportView = (props: {
  query: ReportQuery;
  answerId?: string;
  tool?: ManagerTool;
  citation?: string;
  unit?: CreditUnit;
}) => {
  const result = useUsageReport(props.query, props.answerId);
  return <ReportBody {...props} result={result} />;
};

export const ReportBody = ({
  query,
  tool,
  citation,
  result,
  unit,
}: {
  result: ReturnType<typeof useUsageReport>;
  citation?: string;
  query: ReportQuery;
  tool?: ManagerTool;
  unit?: CreditUnit;
}) => {
  const { t, i18n } = useTranslation('orgReporting');
  const { error, data: r, revalidate, isValidating } = result;
  if (error) return <Failure retry={revalidate} />;
  if (!r) return <SkeletonBar height={80} width={220} />;
  const displayUnit = unit ?? r.displayUnit;
  const empty = !r.daily.length;
  return (
    <Flexbox gap={16}>
      {citation && citation !== r.revision && <Text role="status">{t('manager.changed')}</Text>}
      {!empty && (
        <Flexbox horizontal align="center" gap={20} wrap="wrap">
          <Flexbox gap={4}>
            <Text fontSize={12} type="secondary">
              {t(displayUnit === 'usd' ? 'usage.billedUsd' : 'usage.billed')}
            </Text>
            <DualCredit strong fontSize={22} micro={r.micro} unit={displayUnit} />
          </Flexbox>
          <Text>{t('usage.requests', { value: r.requests.toLocaleString(i18n.language) })}</Text>
          {r.unresolved > 0 && <Text>{t('usage.unresolved', { value: r.unresolved })}</Text>}
          {r.estimates > 0 && (
            <Text>
              {t('usage.estimated', {
                amount: compactCredit(r.estimated, i18n.language, displayUnit),
                value: r.estimates,
              })}
            </Text>
          )}
        </Flexbox>
      )}
      {(!tool || tool === 'members') && !query.memberId && (
        <Text fontSize={13} type="secondary">
          {t('usage.roster', r.roster)}
        </Text>
      )}
      {empty && (
        <Surface
          className={orgStyles.surface}
          title={<span className={orgStyles.h2}>{t('usage.trend')}</span>}
        >
          <Empty icon={BarChart3Icon} title={t('usage.empty')} />
        </Surface>
      )}
      {!empty && (!tool || tool === 'trend') && <Trend report={r} unit={displayUnit} />}
      {!empty && (!tool || tool === 'topics') && <Topics report={r} unit={displayUnit} />}
      {!empty && (!tool || tool === 'assistants') && (
        <Text fontSize={13} type="secondary">
          {r.assistantRequests === null
            ? t('privacy.assistants')
            : t('usage.assistants', { value: r.assistantRequests })}
        </Text>
      )}
      <Flexbox horizontal align="center" gap={12} wrap="wrap">
        <Text fontSize={12} type="secondary">
          {t('usage.source', {
            time: localDate(r.asOf, i18n.language),
            version: r.zoneVersions.join(', ') || r.zoneVersion,
          })}{' '}
          · <bdi>{r.revision.slice(0, 12)}</bdi>
        </Text>
        <Button loading={isValidating} size="small" type="text" onClick={() => void revalidate()}>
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
        <ReportPreferences orgId={query.orgId} unit={displayUnit} />
      )}
    </Flexbox>
  );
};

export const OrgReport = (scope: ReportProps) => {
  const { t, ready } = useTranslation('orgReporting');
  if (!ready) return <SkeletonBar height={80} width={220} />;
  return (
    <Flexbox gap={12} style={{ minWidth: 0 }}>
      <span className={orgStyles.h2}>{t('usage.title')}</span>
      <DateRange scope={scope}>
        {(query) => <ReportView query={query} unit={scope.unit} />}
      </DateRange>
    </Flexbox>
  );
};
