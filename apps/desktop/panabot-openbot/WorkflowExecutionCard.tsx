import { Button, Square } from '@openbot/ui';
import { ClampedText } from '@openbot/ui/features/workflows/workflow-node-parts';
import { useText } from '@openbot/ui/text';
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';

import type { PanabotRun, PanabotRunStatus } from '../src/common/panabot/contracts';
import { AgentPortrait } from './AgentPortrait';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';
import { runReasonLabel } from './presentation';
import { RunAnswer } from './RunAnswer';

interface Props {
  agentName: (id: string) => string;
  at: number;
  busy: boolean;
  client: WorkspaceClient;
  copy: Record<
    PanabotRunStatus | 'resumeStep' | 'retryStep' | 'skipped' | 'step' | 'stop' | 'waitingPrevious',
    string
  >;
  enabledAgents: ReadonlySet<string>;
  onAnswer: (id: string, answer: string) => Promise<boolean>;
  onResume: (run: PanabotRun) => void;
  onStop: () => void;
  open: boolean;
  openRun?: (run: PanabotRun) => void;
  state: EmbeddedWorkspace;
  steps: PanabotRun[];
}

const skipped = (run: PanabotRun) => run.reason === 'PANABOT_WORKFLOW_CONDITION';
const finished = (run: PanabotRun) => run.status === 'succeeded' || skipped(run);

function formatElapsed(startedAt: number, now: number): string {
  const totalSeconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function liveLabels(locale: string) {
  if (locale.startsWith('fa')) {
    return {
      thinking: 'در حال تحلیل و اجرای این گام...',
      usingTool: 'در حال اجرای ابزار',
    };
  }
  if (locale.startsWith('fr')) {
    return {
      thinking: 'Analyse et exécution de cette étape...',
      usingTool: 'Exécution de l’outil',
    };
  }
  return {
    thinking: 'Thinking and running this step...',
    usingTool: 'Running tool',
  };
}

export function WorkflowExecutionCard(props: Props) {
  const { t, format } = useText();
  const labels = () => liveLabels(props.state.locale);
  const botsById = createMemo(() => new Map(props.state.snapshot.bots.map((bot) => [bot.id, bot])));
  const isActive = createMemo(() =>
    props.steps.some(({ status }) => status === 'running' || status === 'queued'),
  );
  const isRunning = createMemo(() => props.steps.some(({ status }) => status === 'running'));
  const completedCount = createMemo(() => props.steps.filter((run) => finished(run)).length);
  const [now, setNow] = createSignal(Date.now());

  createEffect(isActive, (active) => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  });

  const statusText = (run: PanabotRun) =>
    skipped(run) ? props.copy.skipped : props.copy[run.status];
  const overallStatus = () => {
    const step = props.steps.find((run) => !finished(run));
    return step ? statusText(step) : props.copy.succeeded;
  };
  const overallTone = () => {
    if (isRunning()) return 'running';
    if (props.steps.some(({ status }) => ['blocked', 'failed', 'needs_review'].includes(status)))
      return 'error';
    if (props.steps.every((run) => finished(run))) return 'succeeded';
    return 'pending';
  };

  return (
    <details class="wfn-card panabot-wf-exec-card" data-tone={overallTone()} open={props.open}>
      <Show when={isRunning()}>
        <div aria-hidden="true" class="panabot-wf-progress-bar">
          <div class="panabot-wf-progress-fill" />
        </div>
      </Show>
      <summary class="panabot-wf-exec-summary">
        <span class="panabot-wf-exec-summary-main">
          <span aria-hidden="true" class="panabot-wf-status-dot" data-tone={overallTone()} />
          <span aria-live={props.open ? 'polite' : undefined} class="panabot-wf-exec-status">
            {overallStatus()}
          </span>
          <span class="panabot-wf-step-counter">
            {format.number(completedCount())}/{format.number(props.steps.length)}
          </span>
          <Show when={isActive()}>
            <bdi class="panabot-group-elapsed" dir="ltr">
              {formatElapsed(props.at, now())}
            </bdi>
          </Show>
        </span>
        <span class="panabot-wf-exec-summary-meta">
          {t('workflow.canvas.switcher.steps', { count: props.steps.length })} ·{' '}
          <time datetime={new Date(props.at).toISOString()}>
            {new Date(props.at).toLocaleString(props.state.locale)}
          </time>
        </span>
      </summary>
      <Show
        when={props.steps.some(
          ({ status }) => !['succeeded', 'failed', 'cancelled'].includes(status),
        )}
      >
        <div class="panabot-actions panabot-execution-actions">
          <Button
            disabled={props.busy}
            size="xs"
            type="button"
            variant="outline"
            onClick={props.onStop}
          >
            <Square aria-hidden="true" />
            {props.copy.stop}
          </Button>
        </div>
      </Show>
      <ol class="panabot-run-steps">
        <For each={props.steps} keyed={(run) => run.id}>
          {(run, index) => {
            const waitingPrev = () =>
              run().status === 'queued' &&
              props.steps.slice(0, index()).some((item) => !finished(item));
            const stepStatus = () =>
              waitingPrev() ? props.copy.waitingPrevious : statusText(run());
            const stepTone = () => {
              if (run().status === 'running') return 'running';
              if (finished(run())) return 'succeeded';
              if (['blocked', 'failed', 'needs_review'].includes(run().status)) return 'error';
              return 'pending';
            };
            const live = () => {
              const active = props.client.progress();
              return run().status === 'running' && active?.id === run().id ? active : null;
            };
            const questionPrompt = createMemo(() => {
              const pending = run().questions?.at(-1);
              return run().status === 'waiting_user' && pending?.answer === null
                ? pending.prompt
                : undefined;
            });
            return (
              <li class="panabot-wf-step-item" data-tone={stepTone()}>
                <div class="panabot-wf-step-head">
                  <div class="panabot-wf-step-title">
                    <span aria-hidden="true" class="panabot-wf-status-dot" data-tone={stepTone()} />
                    <AgentPortrait
                      class="panabot-group-avatar"
                      mood={run().status === 'running' ? 'working' : 'idle'}
                      portrait={botsById().get(run().botId)?.portrait}
                      seed={run().botId}
                    />
                    <strong>
                      {props.copy.step} {format.number(run().workflow!.step)} ·{' '}
                      {props.agentName(run().botId)}
                    </strong>
                    <span class="panabot-wf-step-badge" data-tone={stepTone()}>
                      {stepStatus()}
                    </span>
                  </div>
                  <Show when={run().status === 'running'}>
                    <bdi class="panabot-group-elapsed" dir="ltr">
                      {formatElapsed(run().createdAt, now())}
                    </bdi>
                  </Show>
                </div>

                <Show when={live()?.activeTool}>
                  {(tool) => (
                    <div class="panabot-tool-badge panabot-group-tool-pill" dir="ltr">
                      <span aria-hidden="true" class="panabot-tool-badge-dot" />
                      <code class="panabot-tool-badge-name">{tool()}</code>
                    </div>
                  )}
                </Show>

                <Show when={!skipped(run()) && runReasonLabel(props.state, run())}>
                  {(reason) => <p class="panabot-run-reason">{reason()}</p>}
                </Show>

                <Show
                  when={run().result || live()?.text.trim()}
                  fallback={
                    <Show when={run().status === 'running'}>
                      <div class="panabot-group-thinking">
                        <span aria-hidden="true" class="panabot-typing-dots">
                          <span />
                          <span />
                          <span />
                        </span>
                        <span class="panabot-studio-muted">
                          {live()?.activeTool ? labels().usingTool : labels().thinking}
                        </span>
                      </div>
                    </Show>
                  }
                >
                  {(result) => (
                    <div class="panabot-wf-step-output" dir="auto">
                      <Show
                        fallback={<ClampedText value={result()} />}
                        when={run().status === 'running' && !run().result}
                      >
                        <div class="panabot-group-message-body">
                          {result()}
                          <span aria-hidden="true" class="panabot-stream-caret" />
                        </div>
                      </Show>
                    </div>
                  )}
                </Show>

                <Show when={questionPrompt()}>
                  {(prompt) => (
                    <RunAnswer
                      locale={props.state.locale}
                      pending={props.busy}
                      question={prompt()}
                      onAnswer={(answer) => props.onAnswer(run().id, answer)}
                    />
                  )}
                </Show>
                <div class="panabot-actions">
                  <Show
                    when={
                      ['blocked', 'needs_review', 'paused'].includes(run().status) &&
                      props.enabledAgents.has(run().botId)
                    }
                  >
                    <Button
                      disabled={props.busy}
                      size="xs"
                      type="button"
                      variant="outline"
                      onClick={() => props.onResume(run())}
                    >
                      {run().status === 'needs_review'
                        ? props.copy.retryStep
                        : props.copy.resumeStep}
                    </Button>
                  </Show>
                  <Show when={props.openRun}>
                    {(open) => (
                      <Button size="xs" type="button" variant="ghost" onClick={() => open()(run())}>
                        {t('conversation.tasks.panel.openInChat')}
                      </Button>
                    )}
                  </Show>
                </div>
              </li>
            );
          }}
        </For>
      </ol>
    </details>
  );
}
