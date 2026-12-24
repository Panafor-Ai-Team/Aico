import { BarChart } from '@lobehub/charts';
import { Button, Flexbox, Icon, Progress, Table, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import {
  BarChart3Icon,
  BriefcaseIcon,
  Code2Icon,
  FileTextIcon,
  GraduationCapIcon,
  HelpCircleIcon,
  LanguagesIcon,
  MailIcon,
  MegaphoneIcon,
  PaletteIcon,
  ScaleIcon,
  SparklesIcon,
  UsersIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { SkeletonBar } from '@/components/Skeleton';
import { aicoPanelStyles } from '@/features/AicoPanels';
import {
  Action,
  creditSummary,
  Directory,
  DualCredit,
  Failure,
  Panel,
} from '@/features/OrgWorkspace/Controls';
import { compactCredit, type CreditUnit, localDate } from '@/features/OrgWorkspace/policy';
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

const CATEGORY_ICON: Record<string, typeof BriefcaseIcon> = {
  correspondence: MailIcon,
  data_analysis: BarChart3Icon,
  finance_legal: ScaleIcon,
  general: SparklesIcon,
  hr: UsersIcon,
  learning: GraduationCapIcon,
  marketing: MegaphoneIcon,
  media: PaletteIcon,
  programming_it: Code2Icon,
  sales_support: BriefcaseIcon,
  strategy_operations: FileTextIcon,
  translation: LanguagesIcon,
  unknown: HelpCircleIcon,
};

const Trend = ({ report, unit }: { report: ReportResult; unit: CreditUnit }) => {
  const { t, i18n } = useTranslation('orgReporting');
  const label = t(unit === 'usd' ? 'usage.billedUsd' : 'usage.billed');
  const isFa = i18n.language.startsWith('fa');
  // Use a stable ASCII series key (`spend`) so Recharts CSS variables and
  // tooltip lookups never break on Persian text or parentheses.
  const rawPoints = trendPoints(report.daily, 'spend', i18n.language);
  const points = rawPoints ? (isFa ? [...rawPoints].reverse() : rawPoints) : null;

  return (
    <Flexbox gap={12}>
      <Text strong fontSize={15}>
        {t('usage.trend')}
      </Text>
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
    <Flexbox gap={10}>
      <Text strong fontSize={15}>
        {t('usage.topics')}
      </Text>
      {report.withheld && (
        <Text fontSize={13} type="secondary">
          {t(`privacy.${report.withheld}`)}
        </Text>
      )}
      {sorted.length > 0 && (
        <div className={aicoPanelStyles.tableScroll}>
          <Table<BreakdownRow>
            dataSource={sorted}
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
                      <Icon icon={CatIcon} size={15} />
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
                      <Flexbox flex={1}>
                        <Progress
                          aria-label={t(`category.${item.category}`)}
                          percent={Math.min(100, item.spendPercent)}
                          showInfo={false}
                          size="small"
                          strokeColor="#0091eb"
                        />
                      </Flexbox>
                      <Text strong fontSize={12} style={{ minWidth: 40 }}>
                        {(item.spendPercent / 100).toLocaleString(i18n.language, {
                          maximumFractionDigits: 1,
                          style: 'percent',
                        })}
                      </Text>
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
        </div>
      )}
    </Flexbox>
  );
};

export const ReportView = ({
  query,
  tool,
  citation,
  answerId,
  unit,
}: {
  answerId?: string;
  citation?: string;
  query: ReportQuery;
  tool?: ManagerTool;
  unit?: CreditUnit;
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
        <Text role="status" type="secondary">
          {t('usage.empty')}
        </Text>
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
    <Panel title={t('usage.title')}>
      <DateRange scope={scope}>
        {(query) => <ReportView query={query} unit={scope.unit} />}
      </DateRange>
    </Panel>
  );
};
