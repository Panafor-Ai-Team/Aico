import { analyticsRange } from '@openbot/contracts/ipc';
import {
  Button,
  IconButton,
  RefreshCw,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@openbot/ui';
import { AgentUsageReport } from '@openbot/ui/features/usage/AgentUsageReport';
import {
  type UsageMetric,
  usageMetricLabels,
  usageMetrics,
  type UsagePeriod,
  usagePeriodDays,
  usagePeriodLabels,
  usagePeriods,
} from '@openbot/ui/features/usage/usage-format';
import { PageHeader } from '@openbot/ui/features/window/PageHeader';
import { useText } from '@openbot/ui/text';
import { createEffect, createMemo, createSignal, onCleanup, Show } from 'solid-js';

import type { PanabotUsageReport } from '../src/common/panabot/contracts';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';
import { sectionTerms } from './sectionLabels';

const all = 'all';
type Report = { phase: 'error' | 'loading' } | { phase: 'ready'; result: PanabotUsageReport };

export function UsageView(props: { client: WorkspaceClient; state: EmbeddedWorkspace }) {
  const { format, t } = useText();
  const copy = () => sectionTerms(props.state.locale);
  const [agentId, setAgentId] = createSignal(all);
  const [period, setPeriod] = createSignal<UsagePeriod>('30d');
  const [suggestedMetric, setSuggestedMetric] = createSignal<UsageMetric>('cost');
  const [selectedMetric, setSelectedMetric] = createSignal<UsageMetric>();
  const metric = () => selectedMetric() ?? suggestedMetric();
  const [refresh, setRefresh] = createSignal(0);
  const [usage, setUsage] = createSignal<Report>({ phase: 'loading' });
  const modelNames = createMemo(
    () => new Map(props.state.models.map(({ id, label }) => [id, label])),
  );
  const result = createMemo(() => {
    const value = usage();
    if (value.phase !== 'ready') return undefined;
    return {
      ...value.result,
      models: value.result.models.map((row) => ({
        ...row,
        model: modelNames().get(row.model) ?? row.model,
      })),
    };
  });
  const costUnavailable = () => {
    const totals = result()?.totals;
    return !!totals?.turns && totals.estimatedCostUsd === null;
  };
  const costNotice = () => {
    const totals = result()?.totals;
    if (!totals?.turns) return;
    if (costUnavailable()) return copy().usageCostUnavailable;
    if (metric() === 'cost' && totals.unpricedRecords)
      return copy().usagePartialCost(
        format.number(totals.turns - totals.unpricedRecords),
        format.number(totals.turns),
      );
  };
  const loading = () => usage().phase === 'loading';
  const sequence = createMemo(() => props.state.snapshot.sequence);
  const bots = createMemo(() => new Map(props.state.snapshot.bots.map((bot) => [bot.id, bot])));
  const label = (id: string) =>
    id === all ? t('usage.panel.allAgents') : (bots().get(id)?.name ?? id);
  const refetch = () => setRefresh((value) => value + 1);
  let generation = 0;
  let displayedFilters = '';
  onCleanup(() => generation++);
  createEffect(
    () => ({
      agentId: agentId(),
      days: usagePeriodDays[period()],
      refresh: refresh(),
      sequence: sequence(),
    }),
    ({ agentId, days, refresh }) => {
      const request = ++generation;
      const filters = JSON.stringify([agentId, days, refresh]);
      const background = displayedFilters === filters && usage().phase === 'ready';
      if (!background) setUsage({ phase: 'loading' });
      const { startDate, endDate, timeZone } = analyticsRange(agentId, days);
      void props.client
        .request<PanabotUsageReport>({
          range: { ...(agentId !== all && { agentId }), endDate, startDate, timeZone },
          type: 'usage',
        })
        .then(
          (result) => {
            if (generation !== request) return;
            const { estimatedCostUsd, missingUsageTurns, turns } = result.totals;
            setSuggestedMetric(
              estimatedCostUsd === null && turns > missingUsageTurns ? 'tokens' : 'cost',
            );
            displayedFilters = filters;
            setUsage({ phase: 'ready', result });
          },
          () => {
            if (generation === request && !background) setUsage({ phase: 'error' });
          },
        );
    },
  );
  let body: HTMLDivElement | undefined;
  let metricTrigger: HTMLButtonElement | undefined;

  return (
    <section aria-label={t('usage.panel.label')} class="agent-usage" data-panabot-section="usage">
      <PageHeader class="agent-usage-header" title={t('usage.panel.title')}>
        <div class="agent-usage-controls">
          <ReportSelect
            label={t('usage.panel.agents')}
            options={[all, ...bots().keys()]}
            text={label}
            value={agentId()}
            onChange={setAgentId}
          />
          <ReportSelect
            label={t('usage.panel.metric')}
            options={usageMetrics}
            text={(value: UsageMetric) => t(usageMetricLabels[value])}
            triggerRef={(element) => (metricTrigger = element)}
            value={metric()}
            onChange={setSelectedMetric}
          />
          <ReportSelect
            label={t('usage.panel.period')}
            options={usagePeriods}
            text={(value: UsagePeriod) => t(usagePeriodLabels[value])}
            value={period()}
            onChange={setPeriod}
          />
          <IconButton
            disabled={loading()}
            label={t('usage.panel.refresh')}
            variant="outline"
            onClick={refetch}
          >
            <RefreshCw aria-hidden="true" />
          </IconButton>
        </div>
      </PageHeader>
      <div aria-busy={loading()} class="agent-usage-body" ref={(element) => (body = element)}>
        <Show when={loading()}>
          <div class="agent-usage-loading" role="status">
            <span>{t('usage.panel.loading')}</span>
            <div class="agent-usage-placeholder" />
          </div>
        </Show>
        <Show when={usage().phase === 'error'}>
          <div class="agent-usage-notice">
            <p role="alert">{t('usage.panel.loadFailed')}</p>
            <Button variant="secondary" onClick={refetch}>
              {t('common.retry')}
            </Button>
          </div>
        </Show>
        <Show when={result()}>
          {(result) => (
            <div class="agent-usage-report">
              <Show when={costNotice()}>
                {(notice) => (
                  <div class="agent-usage-notice">
                    <p role="status">{notice()}</p>
                    <Show
                      when={
                        metric() === 'cost' &&
                        costUnavailable() &&
                        result().totals.turns > result().totals.missingUsageTurns
                      }
                    >
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setSelectedMetric('tokens');
                          metricTrigger?.focus();
                        }}
                      >
                        {copy().usageShowTokens}
                      </Button>
                    </Show>
                  </div>
                )}
              </Show>
              <Show when={metric() === 'tokens' || !costUnavailable()}>
                <AgentUsageReport
                  agentLabel={(id) => ({ name: label(id), provider: '' })}
                  metric={metric()}
                  result={result()}
                  onReady={() => body?.scrollTo({ top: 0 })}
                />
              </Show>
            </div>
          )}
        </Show>
      </div>
    </section>
  );
}

function ReportSelect<Value extends string>(props: {
  label: string;
  onChange: (value: Value) => void;
  options: readonly Value[];
  text: (value: Value) => string;
  triggerRef?: (element: HTMLButtonElement) => void;
  value: Value;
}) {
  return (
    <Select<Value>
      options={[...props.options]}
      value={props.value}
      itemComponent={(item) => (
        <SelectItem item={item.item}>{props.text(item.item.rawValue)}</SelectItem>
      )}
      onChange={(value) => {
        if (value != null) props.onChange(value);
      }}
    >
      <SelectTrigger aria-label={props.label} ref={props.triggerRef} size="sm">
        <SelectValue<Value>>{(selection) => props.text(selection.selectedOption())}</SelectValue>
      </SelectTrigger>
      <SelectContent />
    </Select>
  );
}
