import { Button, Square } from '@openbot/ui';
import { ClampedText } from '@openbot/ui/features/workflows/workflow-node-parts';
import { useText } from '@openbot/ui/text';
import { For, Show } from 'solid-js';

import type { PanabotRun, PanabotRunStatus } from '../src/common/panabot/contracts';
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

export function WorkflowExecutionCard(props: Props) {
  const { t, format } = useText();
  const statusText = (run: PanabotRun) =>
    skipped(run) ? props.copy.skipped : props.copy[run.status];
  const status = () => {
    const step = props.steps.find((run) => !finished(run));
    return step ? statusText(step) : props.copy.succeeded;
  };

  return (
    <details class="wfn-card" open={props.open}>
      <summary>
        <span aria-live={props.open ? 'polite' : undefined}>{status()}</span> ·{' '}
        {t('workflow.canvas.switcher.steps', { count: props.steps.length })} ·{' '}
        <time datetime={new Date(props.at).toISOString()}>
          {new Date(props.at).toLocaleString(props.state.locale)}
        </time>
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
            const status = () =>
              run().status === 'queued' &&
              props.steps.slice(0, index()).some((item) => !finished(item))
                ? props.copy.waitingPrevious
                : statusText(run());
            const progress = () => {
              const active = props.client.progress();
              return run().status === 'running' && active?.id === run().id
                ? active.text
                : undefined;
            };
            const question = () => {
              const pending = run().questions?.at(-1);
              return run().status === 'waiting_user' && pending?.answer === null
                ? pending
                : undefined;
            };
            return (
              <li>
                <strong>
                  {props.copy.step} {format.number(run().workflow!.step)} ·{' '}
                  {props.agentName(run().botId)} · {status()}
                </strong>
                <Show when={!skipped(run()) && runReasonLabel(props.state, run())}>
                  {(reason) => <p class="panabot-run-reason">{reason()}</p>}
                </Show>
                <Show when={run().result || progress()}>
                  {(result) => (
                    <div dir="auto">
                      <ClampedText value={result()} />
                    </div>
                  )}
                </Show>
                <Show when={question()}>
                  {(pending) => (
                    <RunAnswer
                      locale={props.state.locale}
                      pending={props.busy}
                      question={pending().prompt}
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
