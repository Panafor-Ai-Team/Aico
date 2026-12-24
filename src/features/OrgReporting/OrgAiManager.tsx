import { Block, Button, Flexbox, Icon, Input, Tag, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import {
  ArrowUpRightIcon,
  PlusIcon,
  SendHorizontalIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { SkeletonBar } from '@/components/Skeleton';
import { Action, Failure, Panel } from '@/features/OrgWorkspace/Controls';
import { type CreditUnit, workspacePath } from '@/features/OrgWorkspace/policy';
import {
  type ManagerTool,
  orgReportingService as service,
  type ReportQuery,
} from '@/services/orgReporting';

import { DateRange, type ReportProps } from './DateRange';
import { localDay } from './dates';
import { OrgRecommendations } from './OrgRecommendations';
import { ReportView } from './ReportView';
import { useFetchReport } from './useFetchReport';

const styles = stylex.create({
  shell: {
    display: 'grid',
    gap: 16,
    gridTemplateColumns: {
      '@media (min-width: 900px)': '240px minmax(0, 1fr)',
      'default': 'minmax(0, 1fr)',
    },
  },
  sidebar: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    minWidth: 0,
  },
  threadRow: {
    alignItems: 'center',
    borderRadius: cssVar.borderRadius,
    display: 'flex',
    gap: 6,
    paddingBlock: 6,
    paddingInline: 8,
    backgroundColor: { 'default': null, ':hover': cssVar.colorFillTertiary },
  },
  threadActive: {
    backgroundColor: cssVar.colorFillSecondary,
  },
  threadButton: {
    backgroundColor: 'transparent',
    borderWidth: 0,
    color: cssVar.colorText,
    cursor: 'pointer',
    flexGrow: 1,
    minWidth: 0,
    padding: 0,
    textAlign: 'start',
  },
  startersGrid: {
    display: 'grid',
    gap: 8,
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  },
  starterCard: {
    alignItems: 'center',
    backgroundColor: cssVar.colorFillTertiary,
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadius,
    borderStyle: 'solid',
    borderWidth: 1,
    color: cssVar.colorText,
    cursor: 'pointer',
    display: 'flex',
    gap: 8,
    justifyContent: 'space-between',
    paddingBlock: 12,
    paddingInline: 14,
    textAlign: 'start',
  },
  pane: {
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    minHeight: 420,
    minWidth: 0,
    padding: 16,
  },
});

const tools: ManagerTool[] = [
  'summary',
  'trend',
  'topics',
  'assistants',
  'members',
  'recommendations',
];
type Answer = Awaited<ReturnType<typeof service.history>>[number];

const ManagerSession = ({
  query,
  select,
  unit,
}: {
  query: ReportQuery;
  select: (from: string, to: string) => void;
  unit?: CreditUnit;
}) => {
  const { t, i18n } = useTranslation('orgReporting');
  const [searchParams] = useSearchParams();
  const { from, to, ...scope } = query;
  const [question, setQuestion] = useState(() => (searchParams.get('q') ?? '').slice(0, 400));
  const [selected, setSelected] = useState<{
    id: string;
    narrative?: Awaited<ReturnType<typeof service.ask>>['narrative'];
  }>();
  const [busy, setBusy] = useState<ManagerTool | 'question'>();
  const [failure, setFailure] = useState<'unsupported' | 'failed' | 'limit'>();
  const autoToolRan = useRef(false);
  const { data, error, revalidate } = useFetchReport('history', service.history, scope);

  // Auto-run an allowlisted starter tool when navigated from Overview's quick suggestions.
  const initialTool = searchParams.get('tool');
  useEffect(() => {
    if (autoToolRan.current || !data || !initialTool) return;
    if (!tools.includes(initialTool as ManagerTool)) return;
    autoToolRan.current = true;
    const tool = initialTool as ManagerTool;
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      setBusy(tool);
      setFailure(undefined);
      try {
        const result = await service.ask({ query, tool });
        await revalidate();
        if (active) setSelected({ id: result.answerId, narrative: result.narrative });
      } catch {
        if (active) setFailure('failed');
      } finally {
        if (active) setBusy(undefined);
      }
    })();
    return () => {
      active = false;
    };
  }, [data, initialTool, query, revalidate]);

  if (error) return <Failure retry={revalidate} />;
  if (!data) return <SkeletonBar height={80} width={240} />;

  // A tool result is only renderable while its thread is still in the
  // server-authorized history for these exact filters. Reread on every open.
  const active = data.find(
    (item) => item.id === selected?.id && item.from === from && item.to === to,
  );
  const ask = async (tool?: ManagerTool) => {
    if (busy) return;
    setBusy(tool ?? 'question');
    setFailure(undefined);
    try {
      const result = await service.ask({
        ...(tool ? { tool } : { question: question.trim() }),
        query,
        threadId: active?.threadId,
      });
      await revalidate();
      setSelected({ id: result.answerId, narrative: result.narrative });
      if (!tool) setQuestion('');
    } catch (error) {
      setSelected(undefined);
      const cause = error as { message?: string; data?: { code?: string } };
      setFailure(
        cause?.message === 'MANAGER_QUESTION_UNSUPPORTED'
          ? 'unsupported'
          : cause?.data?.code === 'TOO_MANY_REQUESTS'
            ? 'limit'
            : 'failed',
      );
    } finally {
      setBusy(undefined);
    }
  };
  const open = (answer: Answer) => {
    setFailure(undefined);
    setSelected({ id: answer.id });
    select(answer.from, answer.to);
  };
  const params = new URLSearchParams({ from, to });
  if (scope.teamId) params.set('teamId', scope.teamId);
  const source = workspacePath(
    query.orgId,
    active?.tool === 'recommendations' ? 'finance' : 'overview',
    params.toString(),
  );
  const primaryTools = tools.slice(0, 4);
  const extraTools = tools.slice(4);

  return (
    <div {...stylex.props(styles.shell)}>
      <aside {...stylex.props(styles.sidebar)}>
        <Button
          block
          icon={<Icon icon={PlusIcon} size={15} />}
          onClick={() => {
            setSelected(undefined);
            setFailure(undefined);
          }}
        >
          {t('manager.new')}
        </Button>
        <Text fontSize={12} style={{ paddingInline: 4, paddingTop: 4 }} type="secondary">
          {t('manager.history')}
        </Text>
        {data.length === 0 ? (
          <Text fontSize={12} style={{ paddingInline: 4 }} type="secondary">
            {t('manager.empty')}
          </Text>
        ) : (
          <Flexbox gap={4}>
            {data.map((item) => {
              const isCurrent = active?.id === item.id;
              return (
                <div
                  key={item.id}
                  {...stylex.props(styles.threadRow, isCurrent && styles.threadActive)}
                >
                  <button
                    disabled={!!busy}
                    type="button"
                    {...stylex.props(styles.threadButton)}
                    onClick={() => open(item)}
                  >
                    <Flexbox gap={2} style={{ minWidth: 0 }}>
                      <Text ellipsis fontSize={13} strong={isCurrent}>
                        {t(`prompt.${item.tool}`)}
                      </Text>
                      <Text fontSize={11} type="secondary">
                        {localDay(item.from, i18n.language)} – {localDay(item.to, i18n.language)}
                      </Text>
                    </Flexbox>
                  </button>
                  <Action
                    action={() => service.forget({ ...scope, threadId: item.threadId })}
                    confirmation={t('manager.confirm')}
                    refresh={revalidate}
                  >
                    {t('manager.delete')}
                  </Action>
                </div>
              );
            })}
          </Flexbox>
        )}
      </aside>

      <Block {...stylex.props(styles.pane)} variant="outlined">
        <Flexbox horizontal align="center" gap={8} justify="space-between" wrap="wrap">
          <Tag>
            {t('manager.period', {
              from: localDay(from, i18n.language),
              to: localDay(to, i18n.language),
            })}
          </Tag>
          {active && (
            <Button
              icon={<Icon icon={Trash2Icon} size={14} />}
              size="small"
              type="text"
              onClick={() => setSelected(undefined)}
            >
              {t('manager.new')}
            </Button>
          )}
        </Flexbox>

        {failure && (
          <Text role="alert" type="danger">
            {t(`manager.${failure}`)}
          </Text>
        )}

        {active ? (
          <Flexbox gap={12} style={{ flex: 1 }}>
            <Flexbox horizontal align="center" gap={8}>
              <Icon icon={SparklesIcon} size={16} />
              <Text strong fontSize={16}>
                {t(`prompt.${active.tool}`)}
              </Text>
            </Flexbox>
            {selected?.narrative && <Text>{t(`manager.narrative.${selected.narrative}`)}</Text>}
            {active.tool === 'recommendations' ? (
              <OrgRecommendations {...scope} answerId={active.id} />
            ) : (
              <ReportView
                answerId={active.id}
                citation={active.revision}
                query={query}
                tool={active.tool}
                unit={unit}
              />
            )}
            <Flexbox horizontal gap={12} wrap="wrap">
              <Link
                to={
                  active.tool === 'recommendations'
                    ? source + '&financeTab=recommendations'
                    : source
                }
              >
                {t('manager.source')}
              </Link>
            </Flexbox>
          </Flexbox>
        ) : (
          <Flexbox gap={16} justify="center" style={{ flex: 1, paddingBlock: 16 }}>
            <Flexbox align="center" gap={6}>
              <Icon icon={SparklesIcon} size={22} />
              <Text strong fontSize={16}>
                {t('manager.title')}
              </Text>
              <Text fontSize={13} type="secondary">
                {t('manager.hint')}
              </Text>
            </Flexbox>
            <div {...stylex.props(styles.startersGrid)}>
              {primaryTools.map((tool) => (
                <button
                  disabled={!!busy}
                  key={tool}
                  type="button"
                  {...stylex.props(styles.starterCard)}
                  onClick={() => void ask(tool)}
                >
                  <span>{t(`prompt.${tool}`)}</span>
                  <Icon icon={ArrowUpRightIcon} size={14} />
                </button>
              ))}
            </div>
            <Flexbox horizontal gap={8} justify="center" wrap="wrap">
              {extraTools.map((tool) => (
                <Button
                  disabled={!!busy}
                  key={tool}
                  loading={tool === busy}
                  size="small"
                  onClick={() => void ask(tool)}
                >
                  {t(`prompt.${tool}`)}
                </Button>
              ))}
            </Flexbox>
          </Flexbox>
        )}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (question.trim().length >= 2) void ask();
          }}
        >
          <Flexbox horizontal align="end" gap={8} wrap="wrap">
            <Flexbox flex={1} style={{ minWidth: 200 }}>
              <Input
                aria-label={t('manager.question')}
                dir="auto"
                disabled={!!busy}
                maxLength={400}
                placeholder={t('manager.placeholder')}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
              />
            </Flexbox>
            <Button
              disabled={!!busy || question.trim().length < 2}
              htmlType="submit"
              icon={<Icon icon={SendHorizontalIcon} size={15} />}
              loading={busy === 'question'}
              type="default"
            >
              {t('manager.ask')}
            </Button>
          </Flexbox>
        </form>
      </Block>
    </div>
  );
};

export const OrgAiManager = (scope: ReportProps) => {
  const { t, ready } = useTranslation('orgReporting');
  if (!ready) return <SkeletonBar height={80} width={220} />;
  return (
    <Panel description={t('manager.hint')} title={t('manager.title')}>
      <DateRange scope={scope}>
        {(query, select) => (
          <ManagerSession
            key={JSON.stringify({ orgId: scope.orgId, teamId: scope.teamId })}
            query={query}
            select={select}
            unit={scope.unit}
          />
        )}
      </DateRange>
    </Panel>
  );
};
