import type { AvatarMood } from '@openbot/brand/bloub-avatar-motion';
import { Button, Textarea } from '@openbot/ui';
import type { AgentProfile } from '@openbot/ui/data';
import { AgentChatEmptyState } from '@openbot/ui/features/conversation/AgentChatEmptyState';
import { ConversationHeader } from '@openbot/ui/features/conversation/ConversationHeader';
import { AgentThreadView } from '@openbot/ui/features/conversation/threads/AgentThreadView';
import {
  MAIN_THREAD_ID,
  type ThreadItem,
} from '@openbot/ui/features/conversation/threads/thread-types';
import { ThreadHeader } from '@openbot/ui/features/conversation/threads/ThreadHeader';
import { createEffect, createMemo, createSignal, Show } from 'solid-js';

import type { PanabotAttachment, PanabotBot, PanabotRun } from '../src/common/panabot/contracts';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';
import { labelsFor } from './labels';
import { ModelPicker } from './ModelPicker';
import {
  agentProfile,
  attachment,
  isRunning,
  runMessages,
  runReasonLabel,
  runTask,
} from './presentation';

export interface Draft {
  files: PanabotAttachment[];
  text: string;
}

export function Conversation(props: {
  agent: PanabotBot;
  avatarMood?: AvatarMood;
  agents: AgentProfile[];
  client: WorkspaceClient;
  draft: Draft;
  draftKey: string;
  edit: () => void;
  error: () => void;
  restore: () => void;
  focusRun?: { messageId: string; nonce: number };
  newThread: () => void;
  selectThread: (id: string) => void;
  state: EmbeddedWorkspace;
  threadId: string;
  threads: ThreadItem[];
  updateDraft: (key: string, update: (draft: Draft) => Draft) => void;
}) {
  const copy = () => labelsFor(props.state.locale);
  const agent = createMemo(() => agentProfile(props.agent));
  const [history, setHistory] = createSignal<PanabotRun[]>([]);
  const [more, setMore] = createSignal(true);
  const [historyFailed, setHistoryFailed] = createSignal(false);
  const [loading, setLoading] = createSignal(false);
  const [closedTabs, setClosedTabs] = createSignal(new Set<string>());
  const [answering, setAnswering] = createSignal(false);
  const [answer, setAnswer] = createSignal('');
  const [preview, setPreview] = createSignal<{ name: string; text: string }>();
  const [dictating, setDictating] = createSignal(false);
  const [pendingWallet, setPendingWallet] = createSignal<string | null>();
  let generation = 0;
  const threadId = () => (props.threadId === MAIN_THREAD_ID ? null : props.threadId);
  const visibleRuns = createMemo(() => {
    const sameThread = (run: PanabotRun) =>
      run.botId === props.agent.id && (run.threadId ?? null) === threadId();
    const runs = new Map(
      history()
        .filter(sameThread)
        .map((run) => [run.id, run]),
    );
    for (const run of props.state.snapshot.runs) {
      if (sameThread(run)) runs.set(run.id, run);
    }
    return [...runs.values()].sort((a, b) => a.createdAt - b.createdAt);
  });
  const latest = () => visibleRuns().at(-1);
  const messages = createMemo(() => {
    const progress = props.client.progress();
    return visibleRuns().flatMap((run) => {
      const entries = runMessages(run, progress?.id === run.id ? progress.text : undefined);
      const reply = entries[1];
      if (reply && run.result) {
        reply.attachments = props.state.snapshot.artifacts
          .filter(({ runId }) => runId === run.id)
          .map(attachment);
      }
      return entries;
    });
  });
  const newestQuestion = () => latest()?.questions?.find((question) => question.answer === null);
  const billing = () => latest()?.reason?.startsWith('PANABOT_BILLING') === true;
  const personalPayer = (run: PanabotRun) => props.state.canOpenWallet && !run.walletOrganizationId;
  const reasonLabel = (run: PanabotRun) =>
    runReasonLabel(props.state, run) ??
    (run.reason?.startsWith('PANABOT_BILLING')
      ? personalPayer(run)
        ? copy().billing
        : copy().walletAdmin
      : copy().interrupted);
  const files = () => props.draft.files.map(attachment);
  const hasModel = () => props.state.models.some(({ id }) => id === props.agent.model);
  const walletChanging = () =>
    pendingWallet() !== undefined && pendingWallet() !== props.state.wallet.organizationId;

  createEffect(
    () => props.state.wallet.organizationId,
    (organizationId) => {
      if (pendingWallet() === organizationId) setPendingWallet(undefined);
    },
  );

  function selectWallet(organizationId: string | null) {
    if (walletChanging() || organizationId === props.state.wallet.organizationId) return;
    setPendingWallet(organizationId);
    void props.client.request({ organizationId, type: 'selectWallet' }).catch(() => {
      setPendingWallet(undefined);
      props.error();
    });
  }

  async function loadHistory(before?: string) {
    if (loading()) return;
    const request = ++generation;
    setLoading(true);
    setHistoryFailed(false);
    try {
      const page = await props.client.request<{ runs: PanabotRun[]; more: boolean }>({
        before,
        botId: props.agent.id,
        threadId: threadId(),
        type: 'history',
      });
      if (request !== generation) return;
      setHistory((current) => (before ? [...current, ...page.runs] : page.runs));
      setMore(page.more);
    } catch {
      if (request === generation) {
        setHistoryFailed(true);
        props.error();
      }
    } finally {
      if (request === generation) setLoading(false);
    }
  }

  createEffect(
    // Theme, wallet and model updates deliver fresh agent objects for the same
    // conversation. Only switching agents or threads should reset its history.
    () => props.draftKey,
    (key, previousKey) => {
      if (key === previousKey) return;
      generation++;
      setLoading(false);
      setHistory([]);
      setMore(true);
      setAnswer('');
      setPreview(undefined);
      void loadHistory();
    },
  );

  async function attach() {
    const key = props.draftKey;
    try {
      const file = await props.client.request<PanabotAttachment | null>({ type: 'attach' });
      if (file)
        props.updateDraft(key, (current) =>
          current.files.length < 8 && !current.files.some(({ id }) => id === file.id)
            ? { ...current, files: [...current.files, file] }
            : current,
        );
    } catch {
      props.error();
    }
  }

  async function send(text: string) {
    const key = props.draftKey;
    const sent = props.draft;
    if (!text.trim() || props.agent.archived || walletChanging() || !hasModel()) return false;
    try {
      await props.client.command({
        attachmentIds: sent.files.map(({ id }) => id),
        botId: props.agent.id,
        prompt: text.trim(),
        threadId: threadId() ?? undefined,
        type: 'startRun',
        walletOrganizationId: props.state.wallet.organizationId ?? undefined,
      });
      props.updateDraft(key, (current) => ({
        files: current.files === sent.files ? [] : current.files,
        text: current.text === sent.text ? '' : current.text,
      }));
      return true;
    } catch {
      props.error();
      return false;
    }
  }

  async function dictate() {
    if (dictating()) return;
    const key = props.draftKey;
    setDictating(true);
    try {
      const text = await props.client.request<string | null>({ type: 'dictate' });
      if (text)
        props.updateDraft(key, (current) => ({
          ...current,
          text: [current.text, text].filter(Boolean).join(' ').slice(0, 32000),
        }));
    } catch {
      props.error();
    } finally {
      setDictating(false);
    }
  }

  const command = (value: Parameters<WorkspaceClient['command']>[0]) =>
    void props.client.command(value).catch(props.error);
  const request = (value: Parameters<WorkspaceClient['request']>[0]) =>
    void props.client.request(value).catch(props.error);
  const openAttachment = (file: { id: string; name: string }) => {
    const kind = props.state.snapshot.artifacts.some(({ id }) => id === file.id)
      ? 'report'
      : 'attachment';
    void props.client
      .request<{ text: string }>({ id: file.id, kind, type: 'previewFile' })
      .then(({ text }) => setPreview({ name: file.name, text }))
      .catch(props.error);
  };
  const activeTask = () => {
    const last = latest();
    return last ? runTask(last, last.status === 'failed' ? reasonLabel(last) : undefined) : null;
  };
  const setTabClosed = (id: string) => {
    setClosedTabs((current) => new Set([...current, id]));
    if (props.threadId === id) props.selectThread(MAIN_THREAD_ID);
  };

  return (
    <section
      class="conversation-panel panabot-conversation"
      data-agent-working={latest()?.status === 'running' ? '' : undefined}
      data-archived={props.agent.archived ? '' : undefined}
      data-empty-chat={!visibleRuns().length && !loading() && !historyFailed() ? '' : undefined}
    >
      <ConversationHeader
        agent={agent()}
        avatarMood={props.avatarMood}
        titleSelected={props.threadId === MAIN_THREAD_ID}
        modelControl={
          <ModelPicker
            disabled={props.agent.archived || walletChanging()}
            loading={props.state.modelsLoading}
            locale={props.state.locale}
            models={props.state.models}
            selection={{ model: props.agent.model, reasoningEffort: props.agent.reasoningEffort }}
            wallet={{
              loading: props.state.walletBalancesLoading,
              options: props.state.wallets,
              refresh: () => {
                void props.client.request({ type: 'refreshWalletBalances' }).catch(() => {});
              },
              select: selectWallet,
              selected: props.state.wallet,
            }}
            onChange={(selection) => {
              if (
                selection.model === props.agent.model &&
                selection.reasoningEffort === props.agent.reasoningEffort
              )
                return;
              command({
                expectedRevision: props.agent.revision,
                id: props.agent.id,
                instructions: props.agent.instructions,
                name: props.agent.name,
                ...selection,
                type: 'saveBot',
              });
            }}
          />
        }
        threads={
          <ThreadHeader
            activeId={props.threadId}
            archived={[]}
            canStartNew={!props.agent.archived}
            tabs={props.threads.filter(({ id }) => id === props.threadId || !closedTabs().has(id))}
            threads={props.threads}
            onClose={setTabClosed}
            onMove={() => undefined}
            onNew={props.newThread}
            onOpen={props.selectThread}
            onRestore={props.selectThread}
            onCloseOthers={(id) =>
              setClosedTabs(
                new Set(props.threads.filter((item) => item.id !== id).map((item) => item.id)),
              )
            }
            onCloseToTheRight={(id) => {
              const index = props.threads.findIndex((item) => item.id === id);
              setClosedTabs(
                (current) =>
                  new Set([...current, ...props.threads.slice(index + 1).map((item) => item.id)]),
              );
            }}
          />
        }
        onOpenSettings={props.edit}
        onSettingsIntent={() => undefined}
        onOpenChat={
          props.threadId === MAIN_THREAD_ID ? undefined : () => props.selectThread(MAIN_THREAD_ID)
        }
      />
      <Show when={historyFailed() && !visibleRuns().length}>
        <div class="panabot-history-error" role="status">
          <p>{copy().historyError}</p>
          <Button variant="outline" onClick={() => void loadHistory()}>
            {copy().retry}
          </Button>
        </div>
      </Show>
      <Show when={!visibleRuns().length && !loading() && !historyFailed()}>
        <div class="panabot-empty-chat">
          <AgentChatEmptyState
            agent={agent()}
            avatarMood={props.avatarMood}
            heading={props.agent.archived ? copy().archivedChat : copy().startChat}
          />
        </div>
      </Show>
      <AgentThreadView
        agent={agent()}
        agents={props.agents}
        draft={props.draft.text}
        draftAttachments={files()}
        focusMessage={props.focusRun}
        limit={1}
        messages={messages()}
        rowAttachments={files()}
        sendShortcut="enter"
        task={activeTask()}
        waitsForAnswer={latest()?.status === 'waiting_user'}
        attention={
          <>
            <Show when={!props.agent.archived && props.state.models.length && !hasModel()}>
              <div class="composer-notice panabot-run-notice" role="status">
                <span class="panabot-run-notice-message">{copy().chooseModelToSend}</span>
              </div>
            </Show>
            <Show when={latest()}>
              {(run) => (
                <>
                  <Show
                    when={billing() || ['blocked', 'paused', 'needs_review'].includes(run().status)}
                  >
                    <div class="composer-notice panabot-run-notice" role="status">
                      <Show when={run().status !== 'failed'}>
                        <span class="panabot-run-notice-message">{reasonLabel(run())}</span>
                      </Show>
                      <Show when={billing() && personalPayer(run())}>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => request({ type: 'openWallet' })}
                        >
                          {copy().openWallet}
                        </Button>
                      </Show>
                      <Show when={run().status === 'blocked' || run().status === 'paused'}>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => {
                            const status = run().status;
                            if (status === 'blocked' || status === 'paused')
                              command({ expectedStatus: status, id: run().id, type: 'retryRun' });
                          }}
                        >
                          {copy().retry}
                        </Button>
                      </Show>
                    </div>
                  </Show>
                  <Show when={run().status === 'waiting_user' && newestQuestion()}>
                    {(question) => (
                      <form
                        class="panabot-answer"
                        onSubmit={async (event) => {
                          event.preventDefault();
                          if (!answer().trim() || answering()) return;
                          setAnswering(true);
                          try {
                            await props.client.command({
                              answer: answer().trim(),
                              id: run().id,
                              type: 'answerRun',
                            });
                            setAnswer('');
                          } catch {
                            props.error();
                          } finally {
                            setAnswering(false);
                          }
                        }}
                      >
                        <label>
                          {question().prompt}
                          <Textarea
                            aria-label={copy().question}
                            value={answer()}
                            onInput={(event) => setAnswer(event.currentTarget.value)}
                          />
                        </label>
                        <Button disabled={answering()} type="submit">
                          {copy().answer}
                        </Button>
                      </form>
                    )}
                  </Show>
                </>
              )}
            </Show>
          </>
        }
        olderMessages={
          more() && history().length
            ? { loading: loading(), onLoad: () => void loadHistory(history().at(-1)?.id) }
            : undefined
        }
        voice={
          props.agent.archived
            ? undefined
            : {
                blocked: dictating(),
                elapsedSeconds: 0,
                levels: [],
                liveText: '',
                modelProgress: null,
                onCancel: () => undefined,
                onFinish: () => undefined,
                onSend: () => undefined,
                onStart: () => void dictate(),
                phase: 'idle',
              }
        }
        onAttachFiles={props.agent.archived ? undefined : () => void attach()}
        onOpenDraftAttachment={openAttachment}
        onOpenLink={(url) => request({ type: 'openExternal', url })}
        onPreview={openAttachment}
        onRespondApproval={async () => false}
        onSend={send}
        onAttachmentAction={(file) => {
          if (props.state.snapshot.artifacts.some(({ id }) => id === file.id))
            request({ id: file.id, type: 'openArtifact' });
          else openAttachment(file);
        }}
        onDraftChange={(text) =>
          props.updateDraft(props.draftKey, (current) => ({
            ...current,
            text: text.slice(0, 32000),
          }))
        }
        onRemoveAttachment={(file) =>
          props.updateDraft(props.draftKey, (current) => ({
            ...current,
            files: current.files.filter(({ id }) => id !== file.id),
          }))
        }
        onStop={() => {
          const run = latest();
          if (run && isRunning(run)) command({ id: run.id, type: 'cancelRun' });
        }}
      />
      <Show when={props.agent.archived}>
        <div class="panabot-archived-action">
          <Button variant="outline" onClick={props.restore}>
            {copy().restore}
          </Button>
        </div>
      </Show>
      <Show when={preview()}>
        {(item) => (
          <section aria-label={item().name} class="panabot-preview">
            <Button variant="ghost" onClick={() => setPreview(undefined)}>
              {copy().cancel}
            </Button>
            <pre>{item().text}</pre>
          </section>
        )}
      </Show>
    </section>
  );
}
