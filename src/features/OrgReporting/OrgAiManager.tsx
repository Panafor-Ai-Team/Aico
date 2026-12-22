import { Button, Flexbox, Input, Text } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { SkeletonBar } from '@/components/Skeleton';
import { Action, Directory, Failure, Panel } from '@/features/OrgWorkspace/Controls';
import { workspacePath } from '@/features/OrgWorkspace/policy';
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
}: {
  query: ReportQuery;
  select: (from: string, to: string) => void;
}) => {
  const { t, i18n } = useTranslation('orgReporting');
  const { from, to, ...scope } = query;
  const [question, setQuestion] = useState('');
  const [selected, setSelected] = useState<{
    id: string;
    narrative?: Awaited<ReturnType<typeof service.ask>>['narrative'];
  }>();
  const [busy, setBusy] = useState<ManagerTool | 'question'>();
  const [failure, setFailure] = useState<'unsupported' | 'failed' | 'limit'>();
  const { data, error, revalidate } = useFetchReport('history', service.history, scope);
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
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (question.trim().length >= 2) void ask();
        }}
      >
        <Flexbox gap={8}>
          <Input
            dir="auto"
            disabled={!!busy}
            label={t('manager.question')}
            maxLength={400}
            placeholder={t('manager.placeholder')}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
          />
          <Text type="secondary">
            {t('manager.period', {
              from: localDay(from, i18n.language),
              to: localDay(to, i18n.language),
            })}
          </Text>
          <Flexbox horizontal>
            <Button
              disabled={!!busy || question.trim().length < 2}
              htmlType="submit"
              loading={busy === 'question'}
              type="primary"
            >
              {t('manager.ask')}
            </Button>
          </Flexbox>
        </Flexbox>
      </form>
      <Flexbox horizontal gap={8} wrap="wrap">
        {tools.map((tool) => (
          <Button
            disabled={!!busy}
            key={tool}
            loading={tool === busy}
            onClick={() => void ask(tool)}
          >
            {t(`prompt.${tool}`)}
          </Button>
        ))}
      </Flexbox>
      {failure && (
        <Text role="alert" type="danger">
          {t(`manager.${failure}`)}
        </Text>
      )}
      {active && (
        <>
          <Flexbox horizontal align="center" gap={12} justify="space-between" wrap="wrap">
            <Text strong>{t(`prompt.${active.tool}`)}</Text>
            <Button type="text" onClick={() => setSelected(undefined)}>
              {t('manager.new')}
            </Button>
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
            />
          )}
          <Link
            to={active.tool === 'recommendations' ? source + '&financeTab=recommendations' : source}
          >
            {t('manager.source')}
          </Link>
        </>
      )}
      <Text strong>{t('manager.history')}</Text>
      <Directory
        empty={t('manager.empty')}
        rows={data}
        render={(item) => (
          <Flexbox horizontal align="center" gap={8} justify="space-between" wrap="wrap">
            <Flexbox align="start" gap={4}>
              <Button disabled={!!busy} type="text" onClick={() => open(item)}>
                {t(`prompt.${item.tool}`)}
              </Button>
              <Text type="secondary">
                {localDay(item.from, i18n.language)} – {localDay(item.to, i18n.language)} ·{' '}
                <bdi>{item.revision.slice(0, 12)}</bdi>
              </Text>
            </Flexbox>
            <Action
              action={() => service.forget({ ...scope, threadId: item.threadId })}
              confirmation={t('manager.confirm')}
              refresh={revalidate}
            >
              {t('manager.delete')}
            </Action>
          </Flexbox>
        )}
      />
    </>
  );
};

export const OrgAiManager = (scope: ReportProps) => {
  const { t, ready } = useTranslation('orgReporting');
  if (!ready) return <SkeletonBar height={80} width={220} />;
  return (
    <Panel title={t('manager.title')}>
      <Text type="secondary">{t('manager.hint')}</Text>
      <DateRange scope={scope}>
        {(query, select) => (
          <ManagerSession key={JSON.stringify(scope)} query={query} select={select} />
        )}
      </DateRange>
    </Panel>
  );
};
