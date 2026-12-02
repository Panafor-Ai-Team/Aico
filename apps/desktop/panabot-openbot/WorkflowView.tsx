import {
  ArrowDown,
  ArrowUp,
  Bot,
  Button,
  DropdownMenu,
  IconButton,
  Input,
  LayoutGrid,
  Pencil,
  Play,
  Plus,
  Textarea,
  UsersRound,
  X,
} from '@openbot/ui';
import { ClampedText, Field } from '@openbot/ui/features/workflows/workflow-node-parts';
import { WorkflowSwitcher } from '@openbot/ui/features/workflows/WorkflowSwitcher';
import { WorkflowTabs } from '@openbot/ui/features/workflows/WorkflowTabs';
import { useText } from '@openbot/ui/text';
import type { JSX } from '@solidjs/web';
import { createMemo, createSignal, For, Show } from 'solid-js';

import {
  SettingRow,
  SettingRows,
} from '../packages/ui/src/features/workflows/workflow-setting-rows';
import { WorkflowsEmpty } from '../packages/ui/src/features/workflows/WorkflowsEmpty';
import type { PanabotRun, PanabotSnapshot, PanabotWorkflow } from '../src/common/panabot/contracts';
import type { CommandInput, WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';
import { labelsFor } from './labels';
import { runReasonLabel } from './presentation';
import { WorkspaceDialog } from './WorkspaceEditors';

interface Props {
  client: WorkspaceClient;
  openRun?: (run: PanabotRun) => void;
  state: EmbeddedWorkspace;
}
type Step = PanabotWorkflow['steps'][number];
type DraftStep = Step & { key: string };
type Draft = Pick<PanabotWorkflow, 'name'> & { original?: PanabotWorkflow; steps: DraftStep[] };
type InputCommand = Extract<CommandInput, { type: 'retryRun' | 'saveWorkflow' | 'startWorkflow' }>;

const en = {
  add: 'Add step',
  agent: 'Agent',
  condition: 'Run if the previous result contains',
  contact: 'Contact to include in each model request',
  conflict: 'This workflow was changed in another window.',
  down: 'Move step down',
  edit: 'Edit workflow',
  first:
    'The first step has no previous result. Clear its condition or move it below another step.',
  history: 'Recent executions',
  instruction: 'Step instructions',
  needAgent: 'Create an agent to assign a workflow step.',
  none: 'None',
  prompt: 'Starting prompt',
  reload: 'Reload saved version',
  remove: 'Remove step',
  resumeStep: 'Resume step',
  retryStep: 'Retry step',
  retryQuestion: 'Retry this step?',
  retryWarning: 'The previous request was sent to the model. Retrying may use wallet credit again.',
  run: 'Run workflow',
  step: 'Step',
  unavailable: 'Choose an active agent for each step.',
  up: 'Move step up',
  blocked: 'Blocked',
  cancelled: 'Stopped',
  failed: 'Failed',
  needs_review: 'Needs review',
  paused: 'Paused',
  pending: 'Queued',
  running: 'Running',
  skipped: 'Skipped by condition',
  succeeded: 'Completed',
  waiting_user: 'Waiting for you',
  waitingPrevious: 'Waiting for the previous step',
};
const fa: typeof en = {
  add: 'افزودن گام',
  agent: 'ایجنت',
  condition: 'اجرا در صورت وجود این عبارت در نتیجهٔ قبلی',
  contact: 'مخاطبی که در هر درخواست مدل فرستاده می‌شود',
  conflict: 'این گردش‌کار در پنجرهٔ دیگری تغییر کرده است.',
  down: 'انتقال گام به پایین',
  edit: 'ویرایش گردش‌کار',
  first: 'گام اول نتیجهٔ قبلی ندارد. شرط آن را پاک کنید یا این گام را پایین‌تر ببرید.',
  history: 'اجراهای اخیر',
  instruction: 'دستور این گام',
  needAgent: 'برای تعیین مسئول گام، یک ایجنت بسازید.',
  none: 'هیچ‌کدام',
  prompt: 'درخواست آغازین',
  reload: 'بارگیری نسخهٔ ذخیره‌شده',
  remove: 'حذف گام',
  resumeStep: 'ادامهٔ گام',
  retryStep: 'اجرای دوبارهٔ گام',
  retryQuestion: 'این گام دوباره اجرا شود؟',
  retryWarning:
    'درخواست قبلی به مدل ارسال شده است. اجرای دوباره ممکن است دوباره از اعتبار کیف پول کم کند.',
  run: 'اجرای گردش‌کار',
  step: 'گام',
  unavailable: 'برای هر گام یک ایجنت فعال انتخاب کنید.',
  up: 'انتقال گام به بالا',
  blocked: 'متوقف به‌دلیل مانع',
  cancelled: 'متوقف‌شده',
  failed: 'ناموفق',
  needs_review: 'نیازمند بررسی',
  paused: 'مکث‌شده',
  pending: 'در صف',
  running: 'در حال اجرا',
  skipped: 'ردشده به‌دلیل شرط',
  succeeded: 'تکمیل‌شده',
  waiting_user: 'منتظر پاسخ شما',
  waitingPrevious: 'منتظر نتیجهٔ گام قبلی',
};
const fr: typeof en = {
  add: 'Ajouter une étape',
  agent: 'Agent',
  condition: 'Exécuter si le résultat précédent contient',
  contact: 'Contact à inclure dans chaque requête au modèle',
  conflict: 'Ce flux a été modifié dans une autre fenêtre.',
  down: 'Descendre cette étape',
  edit: 'Modifier le flux',
  first:
    'La première étape n’a pas de résultat précédent. Effacez sa condition ou déplacez-la sous une autre étape.',
  history: 'Exécutions récentes',
  instruction: 'Instructions de l’étape',
  needAgent: 'Créez un agent à affecter à une étape.',
  none: 'Aucun',
  prompt: 'Demande initiale',
  reload: 'Recharger la version enregistrée',
  remove: 'Supprimer l’étape',
  resumeStep: 'Reprendre l’étape',
  retryStep: 'Relancer l’étape',
  retryQuestion: 'Relancer cette étape ?',
  retryWarning:
    'La requête précédente a été envoyée au modèle. Une nouvelle tentative peut de nouveau débiter votre portefeuille.',
  run: 'Exécuter le flux',
  step: 'Étape',
  unavailable: 'Choisissez un agent actif pour chaque étape.',
  up: 'Monter cette étape',
  blocked: 'Bloqué',
  cancelled: 'Arrêté',
  failed: 'Échec',
  needs_review: 'À vérifier',
  paused: 'En pause',
  pending: 'En attente',
  running: 'En cours',
  skipped: 'Ignorée selon la condition',
  succeeded: 'Terminée',
  waiting_user: 'Votre réponse est attendue',
  waitingPrevious: 'En attente du résultat de l’étape précédente',
};

const skippedByCondition = (run: PanabotRun) => run.reason === 'PANABOT_WORKFLOW_CONDITION';
const finishedStep = (run: PanabotRun) => run.status === 'succeeded' || skippedByCondition(run);

function move<T>(values: readonly T[], index: number, target: number): T[] {
  const next = [...values];
  if (index >= 0 && target >= 0 && index < next.length && target < next.length) {
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item!);
  }
  return next;
}

function StepCard(props: { index: number; name: string; children: JSX.Element }) {
  return (
    <li class="wfn-node" data-kind="agent">
      <Show when={props.index > 0}>
        <span aria-hidden="true" class="panabot-step-arrow">
          <ArrowDown size={16} />
        </span>
      </Show>
      <span class="wfn-label">
        <Bot aria-hidden="true" />
        {props.name}
      </span>
      <div class="wfn-card">{props.children}</div>
    </li>
  );
}

export function WorkflowView(props: Props) {
  const { t, format } = useText();
  const copy = () =>
    props.state.locale.startsWith('fa') ? fa : props.state.locale.startsWith('fr') ? fr : en;
  const common = () => labelsFor(props.state.locale);
  const workflows = () => props.state.snapshot.workflows;
  const agents = () => props.state.snapshot.bots.filter((bot) => !bot.archived);
  const activeIds = createMemo(() => new Set(agents().map((bot) => bot.id)));
  const agentName = (id: string) =>
    props.state.snapshot.bots.find((bot) => bot.id === id)?.name ?? t('workflow.agent.removed');
  const [tabOrder, setTabOrder] = createSignal<string[]>();
  const [chosen, setChosen] = createSignal<string>();
  const [draft, setDraft] = createSignal<Draft>();
  const [prompt, setPrompt] = createSignal('');
  const [contact, setContact] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<'conflict' | 'unavailable' | 'error'>();
  const [reviewRun, setReviewRun] = createSignal<string>();
  const retries = new Map<string, string>();
  const tabs = createMemo(() => {
    const byId = new Map(workflows().map((flow) => [flow.id, flow]));
    return (tabOrder() ?? Array.from(byId.keys())).flatMap((id) => {
      const item = byId.get(id);
      return item ? [item] : [];
    });
  });
  const selected = () => tabs().find((flow) => flow.id === chosen()) ?? tabs()[0];
  const orderedIds = () => tabs().map((flow) => flow.id);
  const library = () =>
    workflows().map((flow) => ({
      id: flow.id,
      title: flow.name,
      steps: flow.steps.length,
      paused: false,
    }));
  const recent = createMemo(() => {
    const grouped = new Map<string, PanabotRun[]>();
    for (const run of props.state.snapshot.runs) {
      const details = run.workflow;
      if (!details || details.id !== selected()?.id) continue;
      const list = grouped.get(details.executionId) ?? [];
      list.push(run);
      grouped.set(details.executionId, list);
    }
    return [...grouped]
      .map(([id, runs]) => ({
        id,
        at: Math.min(...runs.map((run) => run.createdAt)),
        steps: runs.sort((a, b) => a.workflow!.step - b.workflow!.step),
      }))
      .sort((a, b) => b.at - a.at);
  });
  const tabInfo = createMemo(() => {
    const latest = new Map<string, number>();
    const active = new Set<string>();
    for (const run of props.state.snapshot.runs) {
      if (!run.workflow) continue;
      const id = run.workflow.id;
      latest.set(id, Math.max(latest.get(id) ?? 0, run.updatedAt));
      if (run.status === 'running') active.add(id);
    }
    return tabs().map((flow) => ({
      id: flow.id,
      title: flow.name,
      running: active.has(flow.id),
      updatedAt: latest.has(flow.id) ? new Date(latest.get(flow.id)!).toISOString() : '',
    }));
  });
  const choose = (id: string) => {
    if (selected()?.id !== id) {
      setPrompt('');
      setContact('');
      setReviewRun(undefined);
      setError(undefined);
    }
    if (!orderedIds().includes(id)) setTabOrder([...orderedIds(), id]);
    setChosen(id);
  };
  const setTabs = (ids: string[]) => {
    const current = selected()?.id;
    if (current && !ids.includes(current)) {
      setPrompt('');
      setContact('');
      setReviewRun(undefined);
      setError(undefined);
      setChosen(ids.at(-1));
    }
    setTabOrder(ids);
  };
  const blankStep = (): DraftStep => ({
    key: crypto.randomUUID(),
    botId: agents()[0]?.id ?? '',
    instruction: '',
  });
  const edit = (flow?: PanabotWorkflow) => {
    if (busy()) return;
    setError(undefined);
    setDraft({
      name: flow?.name ?? '',
      original: flow,
      steps: flow?.steps.map((step) => ({ ...step, key: crypto.randomUUID() })) ?? [blankStep()],
    });
  };
  const changeSteps = (editSteps: (steps: DraftStep[]) => DraftStep[]) => {
    setDraft((current) => current && { ...current, steps: editSteps(current.steps) });
  };
  const updateStep = (key: string, patch: Partial<Step>) =>
    changeSteps((steps) => steps.map((step) => (step.key === key ? { ...step, ...patch } : step)));
  const stepTitle = (index: number) => copy().step + ' ' + format.number(index + 1);
  const validDraft = () => {
    const value = draft();
    return (
      !!value &&
      !!value.name.trim() &&
      !value.steps[0]?.ifPreviousIncludes?.trim() &&
      value.steps.every((step) => activeIds().has(step.botId) && !!step.instruction.trim())
    );
  };
  const transact = async (command: InputCommand): Promise<PanabotSnapshot | undefined> => {
    if (busy()) return;
    const fingerprint = JSON.stringify(command);
    const commandId = retries.get(fingerprint) ?? crypto.randomUUID();
    retries.set(fingerprint, commandId);
    setBusy(true);
    setError(undefined);
    try {
      const snapshot = await props.client.command(command, commandId);
      retries.delete(fingerprint);
      return snapshot;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      setError(
        message.includes('PANABOT_REVISION_CONFLICT')
          ? 'conflict'
          : message.includes('PANABOT_BOT_ARCHIVED')
            ? 'unavailable'
            : 'error',
      );
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const value = draft();
    if (!value || !validDraft()) return;
    const name = value.name.trim();
    const steps = value.steps.map(({ botId, instruction, ifPreviousIncludes }) => ({
      botId,
      instruction: instruction.trim(),
      ...(ifPreviousIncludes?.trim() && { ifPreviousIncludes: ifPreviousIncludes.trim() }),
    }));
    const seen = new Set(workflows().map((flow) => flow.id));
    const original = value.original;
    const state = await transact({
      type: 'saveWorkflow',
      name,
      steps,
      ...(original && { id: original.id, expectedRevision: original.revision }),
    });
    if (!state) return;
    setDraft(undefined);
    const matches = state.workflows.filter(
      (flow) =>
        !seen.has(flow.id) &&
        flow.name === name &&
        flow.steps.length === steps.length &&
        flow.steps.every(
          (step, i) =>
            step.botId === steps[i]!.botId &&
            step.instruction === steps[i]!.instruction &&
            step.ifPreviousIncludes === steps[i]!.ifPreviousIncludes,
        ),
    );
    if (original) choose(original.id);
    else if (matches.length === 1) choose(matches[0]!.id);
  };
  const run = async () => {
    const flow = selected();
    const text = prompt().trim();
    if (!flow || !text || !flow.steps.every((step) => activeIds().has(step.botId))) return;
    const contactId = props.state.snapshot.contacts.find((item) => item.id === contact())?.id;
    if (
      (await transact({
        type: 'startWorkflow',
        id: flow.id,
        expectedRevision: flow.revision,
        prompt: text,
        ...(contactId && { contactId }),
      })) &&
      selected()?.id === flow.id &&
      prompt().trim() === text
    )
      setPrompt('');
  };
  const resume = (run: PanabotRun) => {
    if (run.status === 'needs_review') {
      setError(undefined);
      setReviewRun(run.id);
    } else if (run.status === 'paused' || run.status === 'blocked') {
      void transact({ expectedStatus: run.status, id: run.id, type: 'retryRun' });
    }
  };
  const rename = async (id: string, name: string) => {
    const flow = workflows().find((item) => item.id === id);
    if (flow && name.trim() && name.trim() !== flow.name)
      await transact({
        type: 'saveWorkflow',
        id,
        name: name.trim(),
        expectedRevision: flow.revision,
        steps: flow.steps,
      });
  };
  const feedback = () => (
    <Show when={error()}>
      {(reason) => (
        <p role="alert">
          {reason() === 'error' ? common().error : copy()[reason() as 'conflict' | 'unavailable']}
        </p>
      )}
    </Show>
  );
  const statusText = (run: PanabotRun) =>
    skippedByCondition(run)
      ? copy().skipped
      : copy()[run.status === 'queued' ? 'pending' : run.status];

  return (
    <section
      aria-label={t('app.rail.workflows')}
      class="panabot-section panabot-workflow wfn-stage"
      data-panabot-section="workflows"
    >
      <Show
        when={draft()}
        fallback={
          <>
            <Show
              when={selected()}
              fallback={
                <WorkflowsEmpty next={library()[0]} onCreate={() => edit()} onOpen={choose} />
              }
            >
              {(flow) => (
                <>
                  <header class="wfn-hud-top">
                    <div class="wfn-hud">
                      <DropdownMenu.Root placement="bottom-start">
                        <DropdownMenu.Trigger
                          aria-label={t('workflow.canvas.switcher.all')}
                          class="wfn-hud-button"
                        >
                          <LayoutGrid aria-hidden="true" />
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Portal>
                          <WorkflowSwitcher
                            readOnly
                            versionsDisabled
                            copyable={false}
                            current={flow().id}
                            folders={undefined}
                            paused={undefined}
                            portable={false}
                            versions={[]}
                            viewing={undefined}
                            workflows={library()}
                            onFolder={() => undefined}
                            onAction={(action) => {
                              if (action.startsWith('open:')) choose(action.slice(5));
                            }}
                          />
                        </DropdownMenu.Portal>
                      </DropdownMenu.Root>
                    </div>
                    <WorkflowTabs
                      current={flow().id}
                      readOnly={busy()}
                      tabs={tabInfo()}
                      control={{
                        get ids() {
                          return orderedIds();
                        },
                        onClose: (id) => setTabs(orderedIds().filter((value) => value !== id)),
                        onCloseOthers: (id) => setTabs([id]),
                        onCloseRight: (id) =>
                          setTabs(orderedIds().slice(0, orderedIds().indexOf(id) + 1)),
                        onMove: (id, target) =>
                          setTabs(move(orderedIds(), orderedIds().indexOf(id), target)),
                      }}
                      onNew={() => edit()}
                      onOpen={choose}
                      onRename={(id, name) => void rename(id, name)}
                    />
                  </header>
                  <div class="panabot-workflow-scroll">
                    <div class="panabot-workflow-column">
                      <div class="panabot-workflow-topline">
                        <h2 class="panabot-workflow-heading" dir="auto">
                          {flow().name}
                        </h2>
                        <Button
                          disabled={busy()}
                          type="button"
                          variant="outline"
                          onClick={() => edit(flow())}
                        >
                          <Pencil aria-hidden="true" />
                          {copy().edit}
                        </Button>
                      </div>
                      <ol aria-label={flow().name} class="panabot-workflow-steps">
                        <For each={flow().steps} keyed={false}>
                          {(step, index) => (
                            <StepCard
                              index={index}
                              name={stepTitle(index) + ' · ' + agentName(step().botId)}
                            >
                              <Show when={step().ifPreviousIncludes}>
                                {(term) => (
                                  <p class="panabot-workflow-condition">
                                    {copy().condition} <q dir="auto">{term()}</q>
                                  </p>
                                )}
                              </Show>
                              <Field>
                                <ClampedText value={step().instruction} />
                              </Field>
                            </StepCard>
                          )}
                        </For>
                      </ol>

                      <form
                        class="panabot-edit-form panabot-workflow-run-form wfn-card"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void run();
                        }}
                      >
                        <label>
                          {copy().prompt}
                          <Textarea
                            required
                            dir="auto"
                            maxlength={32000}
                            rows={3}
                            value={prompt()}
                            onValueChange={setPrompt}
                          />
                        </label>
                        <Show when={props.state.snapshot.contacts.length > 0}>
                          <SettingRows
                            head={
                              <SettingRow
                                disabled={busy()}
                                name={copy().contact}
                                value={contact()}
                                choices={[
                                  { value: '', label: copy().none, icon: () => <X /> },
                                  ...props.state.snapshot.contacts.map((item) => ({
                                    value: item.id,
                                    label: item.name,
                                    icon: () => <UsersRound />,
                                  })),
                                ]}
                                onChange={setContact}
                              />
                            }
                          />
                        </Show>
                        <Show when={!flow().steps.every((step) => activeIds().has(step.botId))}>
                          <p role="status">{copy().unavailable}</p>
                        </Show>
                        <Button
                          type="submit"
                          disabled={
                            busy() ||
                            !prompt().trim() ||
                            !flow().steps.every((step) => activeIds().has(step.botId))
                          }
                        >
                          <Play aria-hidden="true" />
                          {copy().run}
                        </Button>
                        {feedback()}
                      </form>
                      <Show when={recent().length}>
                        <h3>{copy().history}</h3>
                        <For each={recent()} keyed={(group) => group.id}>
                          {(group, executionIndex) => (
                            <details class="wfn-card" open={executionIndex() === 0}>
                              <summary>
                                <span aria-live={executionIndex() === 0 ? 'polite' : undefined}>
                                  {(() => {
                                    const firstUnfinished = group().steps.find(
                                      (run) => !finishedStep(run),
                                    );
                                    return firstUnfinished
                                      ? statusText(firstUnfinished)
                                      : copy().succeeded;
                                  })()}
                                </span>{' '}
                                ·{' '}
                                {t('workflow.canvas.switcher.steps', {
                                  count: group().steps.length,
                                })}{' '}
                                ·{' '}
                                <time datetime={new Date(group().at).toISOString()}>
                                  {new Date(group().at).toLocaleString(props.state.locale)}
                                </time>
                              </summary>
                              <ol class="panabot-run-steps">
                                <For each={group().steps} keyed={(item) => item.id}>
                                  {(record, stepIndex) => {
                                    const status = () => {
                                      const waitForPrevious =
                                        record().status === 'queued' &&
                                        group()
                                          .steps.slice(0, stepIndex())
                                          .some((run) => !finishedStep(run));
                                      return waitForPrevious
                                        ? copy().waitingPrevious
                                        : statusText(record());
                                    };
                                    const progress = () => {
                                      const active = props.client.progress();
                                      return record().status === 'running' &&
                                        active?.id === record().id
                                        ? active.text
                                        : undefined;
                                    };
                                    const canResume = () =>
                                      ['blocked', 'needs_review', 'paused'].includes(
                                        record().status,
                                      );
                                    return (
                                      <li>
                                        <strong>
                                          {stepTitle(record().workflow!.step - 1)} ·{' '}
                                          {agentName(record().botId)} · {status()}
                                        </strong>
                                        <Show
                                          when={
                                            !skippedByCondition(record()) &&
                                            runReasonLabel(props.state, record())
                                          }
                                        >
                                          {(reason) => <p class="panabot-run-reason">{reason()}</p>}
                                        </Show>
                                        <Show when={record().result || progress()}>
                                          {(result) => <ClampedText value={result()} />}
                                        </Show>
                                        <div class="panabot-actions">
                                          <Show
                                            when={canResume() && activeIds().has(record().botId)}
                                          >
                                            <Button
                                              disabled={busy()}
                                              size="xs"
                                              type="button"
                                              variant="outline"
                                              onClick={() => resume(record())}
                                            >
                                              {record().status === 'needs_review'
                                                ? copy().retryStep
                                                : copy().resumeStep}
                                            </Button>
                                          </Show>
                                          <Show when={props.openRun}>
                                            {(open) => (
                                              <Button
                                                size="xs"
                                                type="button"
                                                variant="ghost"
                                                onClick={() => open()(record())}
                                              >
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
                          )}
                        </For>
                      </Show>
                    </div>
                  </div>
                </>
              )}
            </Show>
          </>
        }
      >
        {(value) => (
          <div class="panabot-workflow-scroll">
            <form
              class="panabot-edit-form panabot-workflow-column"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <h2 class="panabot-workflow-heading">
                {value().original ? copy().edit : t('workflow.canvas.switcher.new')}
              </h2>
              <label>
                {t('workflow.canvas.switcher.name')}
                <Input
                  required
                  dir="auto"
                  maxlength={180}
                  readonly={busy()}
                  value={value().name}
                  onValueChange={(name) => setDraft((current) => current && { ...current, name })}
                />
              </label>
              <Show when={!agents().length}>
                <p role="status">{copy().needAgent}</p>
              </Show>
              <ol class="panabot-workflow-steps">
                <For each={value().steps} keyed={(step) => step.key}>
                  {(step, index) => (
                    <StepCard index={index()} name={stepTitle(index())}>
                      <SettingRows
                        head={
                          <SettingRow
                            disabled={busy() || !agents().length}
                            name={copy().agent}
                            placeholder={t('workflow.agent.choose')}
                            search={t('workflow.agent.search')}
                            value={step().botId}
                            choices={agents().map((agent) => ({
                              value: agent.id,
                              label: agent.name,
                              icon: () => <Bot />,
                            }))}
                            onChange={(botId) => updateStep(step().key, { botId })}
                          />
                        }
                      />
                      <label>
                        {copy().instruction}
                        <Textarea
                          required
                          dir="auto"
                          maxlength={32000}
                          readonly={busy()}
                          rows={3}
                          value={step().instruction}
                          onValueChange={(instruction) => updateStep(step().key, { instruction })}
                        />
                      </label>
                      <Show when={index() > 0 || !!step().ifPreviousIncludes?.trim()}>
                        <label>
                          {copy().condition}
                          <Input
                            dir="auto"
                            maxlength={160}
                            readonly={busy()}
                            value={step().ifPreviousIncludes ?? ''}
                            onValueChange={(ifPreviousIncludes) =>
                              updateStep(step().key, { ifPreviousIncludes })
                            }
                          />
                        </label>
                        <Show when={index() === 0}>
                          <p role="alert">{copy().first}</p>
                        </Show>
                      </Show>
                      <div class="panabot-actions">
                        <IconButton
                          disabled={busy() || index() === 0}
                          label={copy().up}
                          type="button"
                          variant="ghost"
                          onClick={() => changeSteps((steps) => move(steps, index(), index() - 1))}
                        >
                          <ArrowUp />
                        </IconButton>
                        <IconButton
                          disabled={busy() || index() === value().steps.length - 1}
                          label={copy().down}
                          type="button"
                          variant="ghost"
                          onClick={() => changeSteps((steps) => move(steps, index(), index() + 1))}
                        >
                          <ArrowDown />
                        </IconButton>
                        <IconButton
                          disabled={busy() || value().steps.length === 1}
                          label={copy().remove}
                          type="button"
                          variant="ghost"
                          onClick={() =>
                            changeSteps((steps) =>
                              steps.filter((other) => other.key !== step().key),
                            )
                          }
                        >
                          <X />
                        </IconButton>
                      </div>
                    </StepCard>
                  )}
                </For>
              </ol>
              {feedback()}
              <Show when={error() === 'conflict' && value().original}>
                {(saved) => (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => edit(workflows().find((flow) => flow.id === saved().id))}
                  >
                    {copy().reload}
                  </Button>
                )}
              </Show>
              <div class="panabot-actions">
                <Button
                  disabled={busy() || value().steps.length >= 12 || !agents().length}
                  type="button"
                  variant="outline"
                  onClick={() => changeSteps((steps) => [...steps, blankStep()])}
                >
                  <Plus aria-hidden="true" />
                  {copy().add}
                </Button>
                <Button
                  disabled={busy()}
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setDraft(undefined);
                    setError(undefined);
                  }}
                >
                  {common().cancel}
                </Button>
                <Button disabled={busy() || !validDraft()} type="submit">
                  {common().save}
                </Button>
              </div>
            </form>
          </div>
        )}
      </Show>
      <Show when={reviewRun()}>
        {(id) => (
          <WorkspaceDialog close={() => setReviewRun(undefined)} title={copy().retryQuestion}>
            <div class="panabot-edit-form">
              <p>{copy().retryWarning}</p>
              <div class="panabot-actions">
                <Button type="button" variant="ghost" onClick={() => setReviewRun(undefined)}>
                  {common().cancel}
                </Button>
                <Button
                  disabled={busy()}
                  type="button"
                  onClick={() => {
                    const runId = id();
                    setReviewRun(undefined);
                    void transact({
                      expectedStatus: 'needs_review',
                      id: runId,
                      reviewConfirmed: true,
                      type: 'retryRun',
                    });
                  }}
                >
                  {copy().retryStep}
                </Button>
              </div>
            </div>
          </WorkspaceDialog>
        )}
      </Show>
    </section>
  );
}
