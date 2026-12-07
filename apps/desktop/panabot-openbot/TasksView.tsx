import './sections.css';

import type { AgentTask } from '@openbot/contracts/ipc';
import { Button } from '@openbot/ui';
import { AgentTaskMark, agentTaskStatus } from '@openbot/ui/features/conversation/AgentTasks';
import { TaskAnswerCard, TaskPanel } from '@openbot/ui/features/tasks/TaskPanel';
import { TasksPage } from '@openbot/ui/features/tasks/TasksPage';
import { useText } from '@openbot/ui/text';
import { createMemo, createSignal, Show } from 'solid-js';

import type { PanabotCommand, PanabotRun } from '../src/common/panabot/contracts';
import type { EmbeddedWorkspace, WorkspaceAction } from './contract';
import { agentProfile, runReasonLabel, runTask } from './presentation';
import { createSectionFocus, SectionBack } from './SectionDetail';
import { sectionTerms } from './sectionLabels';

type Props = {
  state: EmbeddedWorkspace;
  openRun: (run: PanabotRun) => void;
  request: (action: WorkspaceAction) => Promise<unknown>;
};

const labels = {
  en: {
    blocked: 'Blocked',
    noBot: 'Create an agent to start a task.',
    needs_review: 'Review delivery before retrying',
    paused: 'Paused',
  },
  fa: {
    blocked: 'متوقف به‌دلیل مانع',
    noBot: 'برای شروع کار یک ایجنت بسازید.',
    needs_review: 'پیش از تلاش دوباره وضعیت درخواست را بررسی کنید',
    paused: 'مکث‌شده',
  },
  fr: {
    blocked: 'Bloqué',
    noBot: 'Créez un agent pour lancer une tâche.',
    needs_review: 'Vérifiez la réception avant de réessayer',
    paused: 'En pause',
  },
};

function taskOf(run: PanabotRun): AgentTask {
  const active = run.status === 'running' || run.status === 'waiting_user';
  const state = active
    ? 'running'
    : run.status === 'queued'
      ? 'queued'
      : ['succeeded', 'cancelled'].includes(run.status)
        ? 'closed'
        : 'idle';
  const outcome =
    active || state === 'queued'
      ? null
      : run.status === 'succeeded'
        ? 'completed'
        : run.status === 'failed'
          ? 'failed'
          : 'interrupted';
  return {
    ...runTask(run),
    activeTurnId: active ? run.id : null,
    closedAt: state === 'closed' ? new Date(run.updatedAt).toISOString() : null,
    origin: run.parentId ? 'agent' : 'user',
    outcome,
    state,
    title:
      run.prompt
        .split('\n')
        .find((line) => line.trim())
        ?.slice(0, 180) ?? run.id,
  };
}

export function TasksView(props: Props) {
  const { t } = useText();
  const terms = () => sectionTerms(props.state.locale);
  const focus = createSectionFocus();
  const [draft, setDraft] = createSignal('');
  const [agent, setAgent] = createSignal('');
  const [selected, setSelected] = createSignal<string | null>(null);
  const [width, setWidth] = createSignal(440);
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  let retryStart: { botId: string; prompt: string; commandId: string } | undefined;
  const copy = () =>
    props.state.locale.startsWith('fa')
      ? labels.fa
      : props.state.locale.startsWith('fr')
        ? labels.fr
        : labels.en;
  const bots = createMemo(() =>
    props.state.snapshot.bots.filter((bot) => !bot.archived).map(agentProfile),
  );
  const agentId = () => bots().find((item) => item.id === agent())?.id ?? bots()[0]?.id ?? '';
  const runs = createMemo(() => new Map(props.state.snapshot.runs.map((run) => [run.id, run])));
  const tasks = createMemo(() => props.state.snapshot.runs.map(taskOf));
  const start = async () => {
    if (pending() || !draft().trim()) return;
    const botId = agentId();
    if (!botId) {
      setError(copy().noBot);
      return;
    }
    const prompt = draft().trim();
    if (!retryStart || retryStart.botId !== botId || retryStart.prompt !== prompt)
      retryStart = { botId, commandId: crypto.randomUUID(), prompt };
    setPending(true);
    setError(null);
    try {
      await props.request({ type: 'command', command: { ...retryStart, type: 'startRun' } });
      if (draft().trim() === prompt) setDraft('');
      retryStart = undefined;
    } catch {
      setError(t('conversation.tasks.error.start'));
    } finally {
      setPending(false);
    }
  };
  const action = async (command: PanabotCommand) => {
    if (pending()) return;
    setPending(true);
    setError(null);
    try {
      await props.request({ command, type: 'command' });
    } catch {
      setError(t('conversation.tasks.error.send'));
    } finally {
      setPending(false);
    }
  };
  const close = () => {
    if (!selected()) return;
    setSelected(null);
    focus.restore();
  };
  const select = (id: string | null) => {
    if (!id) return close();
    focus.capture(
      () => focus.find('.tasks-page-row[aria-pressed="true"]') ?? focus.find('.tasks-page-row'),
    );
    setSelected(id);
    focus.detail();
  };
  return (
    <div
      class="panabot-section"
      data-detail={selected() ? '' : undefined}
      data-panabot-section="tasks"
      ref={focus.ref}
    >
      <Show when={selected()}>
        <SectionBack close={close} label={terms().backTasks} />
      </Show>
      <TasksPage
        loaded
        agentId={agentId()}
        agents={bots()}
        draft={draft()}
        focusRequest={0}
        hostName=""
        selectedId={selected()}
        sideWidth={width()}
        startError={error()}
        tasks={tasks()}
        took={null}
        waitOf={(task) => (runs().get(task.id)?.status === 'waiting_user' ? 'answer' : undefined)}
        panel={(id) => (
          <Show when={runs().get(id)}>
            {(current) => {
              const run = () => current();
              const task = () => taskOf(run());
              const status = () => {
                const value = run().status;
                return value === 'paused' || value === 'blocked' || value === 'needs_review'
                  ? copy()[value]
                  : agentTaskStatus(task(), t, value === 'waiting_user' ? 'answer' : undefined);
              };
              const retry = () => {
                const status = run().status;
                if (status === 'paused' || status === 'blocked' || status === 'needs_review')
                  void action({
                    commandId: crypto.randomUUID(),
                    id: run().id,
                    expectedStatus: status,
                    type: 'retryRun',
                  });
              };
              return (
                <TaskPanel
                  task={null}
                  title={task().title}
                  onArchive={close}
                  onClose={close}
                  onRestore={close}
                >
                  <div class="tasks-panel-body">
                    <p class="panabot-task-meta">
                      <AgentTaskMark decorative task={task()} /> {status()}
                      <Show
                        when={props.state.snapshot.bots.find((bot) => bot.id === run().botId)?.name}
                      >
                        {(name) => (
                          <>
                            <span aria-hidden="true">·</span>
                            <bdi>{name()}</bdi>
                          </>
                        )}
                      </Show>
                    </p>
                    <Show when={runReasonLabel(props.state, run())}>
                      {(reason) => (
                        <p class="panabot-task-reason" role="status">
                          {reason()}
                        </p>
                      )}
                    </Show>
                    <Show when={run().prompt.trim() !== task().title.trim()}>
                      <section class="panabot-task-block">
                        <h3>{terms().source}</h3>
                        <p dir="auto">{run().prompt}</p>
                      </section>
                    </Show>
                    <Show when={run().result}>
                      <section class="panabot-task-block">
                        <h3>{terms().result}</h3>
                        <p dir="auto">{run().result}</p>
                      </section>
                    </Show>
                    <Show when={error()}>{(message) => <p role="alert">{message()}</p>}</Show>
                    <div class="panabot-task-actions">
                      <Show
                        when={run().status === 'waiting_user'}
                        fallback={
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => props.openRun(run())}
                          >
                            {t('conversation.tasks.panel.openInChat')}
                          </Button>
                        }
                      >
                        <TaskAnswerCard
                          agentName={
                            props.state.snapshot.bots.find((bot) => bot.id === run().botId)?.name ??
                            task().title
                          }
                          onAnswer={() => props.openRun(run())}
                        />
                      </Show>
                      <Show
                        when={['running', 'queued', 'waiting_user', 'blocked', 'paused'].includes(
                          run().status,
                        )}
                      >
                        <Button
                          disabled={pending()}
                          type="button"
                          variant="ghost"
                          onClick={() =>
                            void action({
                              commandId: crypto.randomUUID(),
                              id: run().id,
                              type: 'cancelRun',
                            })
                          }
                        >
                          {terms().stop}
                        </Button>
                      </Show>
                      <Show when={['blocked', 'paused', 'needs_review'].includes(run().status)}>
                        <Button disabled={pending()} type="button" variant="ghost" onClick={retry}>
                          {t('common.retry')}
                        </Button>
                      </Show>
                    </div>
                  </div>
                </TaskPanel>
              );
            }}
          </Show>
        )}
        onAgentChange={setAgent}
        onDismissStartError={() => setError(null)}
        onDismissTook={close}
        onDraftChange={setDraft}
        onOpenTook={close}
        onSelect={select}
        onSideResize={setWidth}
        onSideResizeEnd={setWidth}
        onStart={() => void start()}
        onTookAgentChange={setAgent}
        onUndo={close}
      />
    </div>
  );
}
