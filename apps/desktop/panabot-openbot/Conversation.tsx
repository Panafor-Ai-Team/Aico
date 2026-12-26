import type { AvatarMood } from '@openbot/brand/bloub-avatar-motion';
import { Button, Input } from '@openbot/ui';
import type { AgentProfile } from '@openbot/ui/data';
import { AgentChatEmptyState } from '@openbot/ui/features/conversation/AgentChatEmptyState';
import { ConversationHeader } from '@openbot/ui/features/conversation/ConversationHeader';
import { AgentThreadView } from '@openbot/ui/features/conversation/threads/AgentThreadView';
import {
  MAIN_THREAD_ID,
  type ThreadItem,
} from '@openbot/ui/features/conversation/threads/thread-types';
import { ThreadHeader } from '@openbot/ui/features/conversation/threads/ThreadHeader';
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';

import {
  MAX_ATTACHMENT_BYTES,
  MAX_DRAFT_ATTACHMENTS,
} from '../src/common/panabot/attachmentLimits.json';
import type {
  PanabotAttachment,
  PanabotBot,
  PanabotParityState,
  PanabotRun,
} from '../src/common/panabot/contracts';
import { DEFAULT_PANABOT_SKILLS, skillSlug } from '../src/common/panabot/defaultSkills';
import { AgentPortrait } from './AgentPortrait';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace, WorkspaceDraft } from './contract';
import { createFileDrop } from './fileDrop';
import { labelsFor } from './labels';
import {
  activityStatus,
  agentProfile,
  attachment,
  currentRun,
  isRunning,
  runMessages,
  runReasonLabel,
  runTask,
  sendPrompt,
  visibleRunErrorDetail,
} from './presentation';
import { RunAnswer } from './RunAnswer';
import { VisualFrame } from './VisualFrame';

const rememberCommand =
  /^(?:\/remember(?=$|[\s:：])|(?:remember|mémorise)\s*[:：]|(?:این را )?به[\s\u200C]+خاطر بسپار(?=$|[\s:：]))/iu;

type MemoryNotice =
  | 'memoryDisabled'
  | 'memoryInvalid'
  | 'memoryPersonal'
  | 'memorySaved'
  | 'memorySensitive'
  | 'memoryUnconfirmed';

export function Conversation(props: {
  agent: PanabotBot;
  avatarMood?: AvatarMood;
  agents: AgentProfile[];
  client: WorkspaceClient;
  draft: WorkspaceDraft;
  draftKey: string;
  edit: () => void;
  error: () => void;
  restore: () => void;
  focusRun?: { messageId: string; nonce: number };
  newThread: () => void;
  selectThread: (id: string) => void;
  state: EmbeddedWorkspace;
  switchingWallet: boolean;
  threadId: string;
  threads: ThreadItem[];
  updateDraft: (key: string, update: (draft: WorkspaceDraft) => WorkspaceDraft) => void;
}) {
  const copy = () => labelsFor(props.state.locale);
  const agent = createMemo(() => agentProfile(props.agent));
  const agentSkills = createMemo(() => {
    const lang = props.state.locale.startsWith('fa')
      ? 'fa'
      : props.state.locale.startsWith('fr')
        ? 'fr'
        : 'en';
    const custom = props.state.snapshot.skills
      .filter((skill) => skill.botIds.includes(props.agent.id))
      .map((skill) => {
        const slug = skillSlug(skill.name);
        const firstLine = skill.content
          .split(/\r?\n/u)
          .map((line) => line.replace(/^#+\s*/u, '').trim())
          .find(Boolean);
        return {
          availableVersion: skill.revision,
          description: firstLine?.slice(0, 120),
          enabled: true,
          installedVersion: skill.revision,
          name: skill.name,
          origin: 'workspace' as const,
          skillId: skill.id,
          slug,
          state: 'installed' as const,
        };
      });
    const customSlugs = new Set(custom.map((item) => item.slug));
    const defaults = DEFAULT_PANABOT_SKILLS.filter((skill) => !customSlugs.has(skill.slug)).map(
      (skill) => ({
        availableVersion: 1,
        description: skill.description[lang],
        enabled: true,
        installedVersion: 1,
        name: skill.name[lang],
        origin: 'managed' as const,
        skillId: `builtin:${skill.slug}`,
        slug: skill.slug,
        state: 'installed' as const,
      }),
    );
    return [...custom, ...defaults];
  });
  const [history, setHistory] = createSignal<PanabotRun[]>([]);
  const [more, setMore] = createSignal(true);
  const [historyFailed, setHistoryFailed] = createSignal(false);
  const [loading, setLoading] = createSignal(false);
  const [closedTabs, setClosedTabs] = createSignal(new Set<string>());
  const [preview, setPreview] = createSignal<{ dataUrl?: string; name: string; text: string }>();
  const [dictating, setDictating] = createSignal(false);
  const [attaching, setAttaching] = createSignal(false);
  const canAttach = () => !props.agent.archived && !props.switchingWallet && !attaching();
  const fileDrop = createFileDrop(canAttach, attach);
  const [attachmentNotice, setAttachmentNotice] = createSignal<
    'attachmentLimit' | 'attachmentError'
  >();
  const [remembering, setRemembering] = createSignal(false);
  const [memoryNotice, setMemoryNotice] = createSignal<MemoryNotice>();
  const [threadVisuals, setThreadVisuals] = createSignal<PanabotParityState['htmlVisuals']>([]);
  const [sideOpen, setSideOpen] = createSignal(false);
  const [sideInput, setSideInput] = createSignal('');
  const [sideBusy, setSideBusy] = createSignal(false);
  const [sideAnswer, setSideAnswer] = createSignal<string>();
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
  const activeRun = createMemo(() => currentRun(visibleRuns()));
  const [sendingKey, setSendingKey] = createSignal<string>();
  const [delayed, setDelayed] = createSignal(false);
  const sending = () => sendingKey() === props.draftKey;
  const activity = () => activityStatus(activeRun(), sending(), delayed());
  // Polling can repeat the same snapshot. Only actual progress resets the timer.
  const heartbeat = createMemo(() => {
    const run = activeRun();
    if (run?.status !== 'running') return sending() ? props.draftKey : undefined;
    const progress = props.client.progress();
    const live = progress?.id === run.id ? progress : undefined;
    return JSON.stringify([run.id, run.updatedAt, live?.activeTool, live?.text]);
  });
  createEffect(heartbeat, (key) => {
    setDelayed(false);
    if (!key) return;
    const timer = window.setTimeout(() => setDelayed(true), 30_000);
    return () => window.clearTimeout(timer);
  });
  const attentionRun = () => {
    const message = props.focusRun?.messageId;
    return (
      (message &&
        visibleRuns().find(
          (run) => run.status === 'waiting_user' && run.id + '-prompt' === message,
        )) ||
      latest()
    );
  };
  const attachments = createMemo(
    () => new Map(props.state.snapshot.attachments.map((file) => [file.id, file] as const)),
  );
  const messages = createMemo(() => {
    const progress = props.client.progress();
    return visibleRuns().flatMap((run) => {
      const entries = runMessages(
        run,
        progress?.id === run.id ? progress.text : undefined,
        attachments(),
      );
      const reply = entries[1];
      if (reply && run.result) {
        reply.attachments = props.state.snapshot.artifacts
          .filter(({ namedFile, runId }) => runId === run.id && namedFile)
          .map(attachment);
      }
      return entries;
    });
  });
  const newestQuestion = () => {
    const question = attentionRun()?.questions?.at(-1);
    return question?.answer === null ? question : undefined;
  };
  const billing = () => attentionRun()?.reason?.startsWith('PANABOT_BILLING') === true;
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

  onCleanup(() => {
    generation++;
  });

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
      setPreview(undefined);
      fileDrop.reset();
      setAttachmentNotice(undefined);
      setMemoryNotice(undefined);
      setSideOpen(false);
      setSideInput('');
      setSideAnswer(undefined);
      void loadHistory();
    },
  );

  async function attach(batch: (File | undefined)[] = [undefined]) {
    if (!canAttach()) return;
    const key = props.draftKey;
    if (props.draft.files.length + batch.length > MAX_DRAFT_ATTACHMENTS) {
      setAttachmentNotice('attachmentLimit');
      return;
    }
    setAttachmentNotice(undefined);
    setAttaching(true);
    try {
      // Import one at a time so a batch never holds all its bytes in memory.
      for (const source of batch) {
        try {
          if (source && source.size > MAX_ATTACHMENT_BYTES) throw new Error('PANABOT_FILE_SIZE');
          const dropped = source
            ? { bytes: new Uint8Array(await source.arrayBuffer()), name: source.name }
            : undefined;
          const file = await props.client.request<PanabotAttachment | null>({
            dropped,
            type: 'attach',
          });
          if (file)
            props.updateDraft(key, (current) =>
              current.files.length < MAX_DRAFT_ATTACHMENTS &&
              !current.files.some(({ id }) => id === file.id)
                ? { ...current, files: [...current.files, file] }
                : current,
            );
        } catch {
          if (key === props.draftKey) setAttachmentNotice('attachmentError');
        }
      }
    } finally {
      setAttaching(false);
    }
  }

  async function send(text: string) {
    const key = props.draftKey;
    const sent = props.draft;
    const prompt = sendPrompt(text, sent.files, copy().filePrompt);
    if (!prompt || !canAttach() || remembering()) return false;
    setAttachmentNotice(undefined);
    setMemoryNotice(undefined);
    const remember = rememberCommand.exec(prompt);
    if (remember) {
      const note = prompt
        .slice(remember[0].length)
        .replace(/^\s*[:：]\s*/u, '')
        .trim();
      if (!props.state.accountMemoryEnabled) {
        setMemoryNotice('memoryDisabled');
        return false;
      }
      if (!note || note.length > 2000) {
        setMemoryNotice('memoryInvalid');
        return false;
      }
      setRemembering(true);
      try {
        await props.client.request({ text: note, type: 'remember' });
        props.updateDraft(key, (current) => ({
          ...current,
          text: current.text === sent.text ? '' : current.text,
        }));
        if (key === props.draftKey) setMemoryNotice('memorySaved');
        return true;
      } catch (error) {
        if (key === props.draftKey)
          setMemoryNotice(
            error instanceof Error && error.message === 'PANABOT_MEMORY_SENSITIVE'
              ? 'memorySensitive'
              : 'memoryUnconfirmed',
          );
        return false;
      } finally {
        setRemembering(false);
      }
    }
    if (!hasModel()) return false;
    setSendingKey(key);
    try {
      await props.client.command({
        attachmentIds: sent.files.map(({ id }) => id),
        botId: props.agent.id,
        prompt,
        threadId: threadId() ?? undefined,
        type: 'startRun',
      });
      props.updateDraft(key, (current) => ({
        files: current.files === sent.files ? [] : current.files,
        text: current.text === sent.text ? '' : current.text,
      }));
      return true;
    } catch {
      props.error();
      return false;
    } finally {
      setSendingKey(undefined);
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
      .request<{ dataUrl?: string; text: string }>({ id: file.id, kind, type: 'previewFile' })
      .then(({ dataUrl, text }) => setPreview({ dataUrl, name: file.name, text }))
      .catch(props.error);
  };
  createEffect(
    () =>
      `${props.agent.id}:${visibleRuns()
        .map((r) => `${r.id}:${r.status}`)
        .join(',')}`,
    (key) => {
      const sep = key.indexOf(':');
      const botId = key.slice(0, sep);
      const rawEntries = key.slice(sep + 1);
      if (!rawEntries) {
        setThreadVisuals([]);
        return;
      }
      const allowed = new Set(rawEntries.split(',').map((item) => item.split(':')[0]!));
      let cancelled = false;
      void props.client
        .request<PanabotParityState | null>({ botId, type: 'parityState' })
        .then((parity) => {
          if (cancelled || !parity) return;
          setThreadVisuals(parity.htmlVisuals.filter((v) => allowed.has(v.runId)));
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    },
  );
  const activeTool = () => {
    const progress = props.client.progress();
    const last = activeRun();
    return progress && last && progress.id === last.id ? progress.activeTool : undefined;
  };
  const askSide = async () => {
    const question = sideInput().trim();
    if (!question || sideBusy()) return;
    const key = props.draftKey;
    setSideBusy(true);
    try {
      const res = await props.client.request<{ answer: string }>({
        action: {
          botId: props.agent.id,
          question,
          threadId: threadId(),
          type: 'askSideQuestion',
        },
        botId: props.agent.id,
        type: 'parityAction',
      });
      if (key !== props.draftKey) return;
      setSideAnswer(res?.answer || '');
      setSideInput('');
    } catch {
      if (key === props.draftKey) props.error();
    } finally {
      setSideBusy(false);
    }
  };
  const activeTask = () => {
    const last = activeRun();
    return last ? runTask(last, last.status === 'failed' ? reasonLabel(last) : undefined) : null;
  };
  const setTabClosed = (id: string) => {
    setClosedTabs((current) => new Set([...current, id]));
    if (props.threadId === id) props.selectThread(MAIN_THREAD_ID);
  };

  return (
    <section
      class="conversation-panel panabot-conversation"
      data-agent-working={activeRun()?.status === 'running' ? '' : undefined}
      data-archived={props.agent.archived ? '' : undefined}
      data-empty-chat={!visibleRuns().length && !loading() && !historyFailed() ? '' : undefined}
      onDragEnter={fileDrop.over}
      onDragLeave={fileDrop.leave}
      onDragOver={fileDrop.over}
      onDrop={fileDrop.drop}
    >
      <Show when={fileDrop.active()}>
        <div class="panabot-drop-hint">{copy().dropFiles}</div>
      </Show>
      <ConversationHeader
        agent={agent()}
        avatarMood={props.avatarMood}
        titleSelected={props.threadId === MAIN_THREAD_ID}
        threads={
          <>
            <Show when={props.state.computerControlSupported && !props.agent.archived}>
              <Button
                class="no-drag"
                size="sm"
                type="button"
                variant="ghost"
                onClick={() =>
                  request({ botId: props.agent.id, panel: 'device', type: 'openPanel' })
                }
              >
                {copy().desktopControl}
              </Button>
            </Show>
            <ThreadHeader
              activeId={props.threadId}
              archived={[]}
              canStartNew={!props.agent.archived}
              threads={props.threads}
              tabs={props.threads.filter(
                ({ id }) => id === props.threadId || !closedTabs().has(id),
              )}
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
          </>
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
        skills={agentSkills()}
        task={activeTask()}
        waitsForAnswer={attentionRun()?.status === 'waiting_user'}
        attention={
          <>
            <Show when={!props.agent.archived && props.state.models.length && !hasModel()}>
              <div class="composer-notice panabot-run-notice" role="status">
                <span class="panabot-run-notice-message">{copy().chooseModelToSend}</span>
              </div>
            </Show>
            <Show
              when={
                activeRun()?.status === 'running' &&
                visibleRuns().some((run) => run.status === 'queued')
              }
            >
              <div class="composer-notice panabot-run-notice" role="status">
                <span class="panabot-run-notice-message">{copy().queuedMessage}</span>
              </div>
            </Show>
            <Show when={attentionRun()}>
              {(run) => (
                <>
                  <Show
                    when={
                      billing() ||
                      ['blocked', 'failed', 'paused', 'needs_review'].includes(run().status)
                    }
                  >
                    <div class="composer-notice panabot-run-notice" role="status">
                      <div class="panabot-run-notice-message">
                        <span>{reasonLabel(run())}</span>
                        <Show when={visibleRunErrorDetail(props.state, run())}>
                          {(detail) => (
                            <code class="panabot-run-notice-detail">
                              <bdi dir="ltr">{detail()}</bdi>
                            </code>
                          )}
                        </Show>
                      </div>
                      <div class="panabot-run-notice-actions">
                        <Show when={billing() && personalPayer(run())}>
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => request({ type: 'openWallet' })}
                          >
                            {copy().openWallet}
                          </Button>
                        </Show>
                        <Show
                          when={
                            run().status === 'blocked' ||
                            run().status === 'failed' ||
                            run().status === 'paused' ||
                            (run().status === 'needs_review' && !run().groupId && !run().parentId)
                          }
                        >
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                              const status = run().status;
                              if (
                                status === 'blocked' ||
                                status === 'failed' ||
                                status === 'paused' ||
                                status === 'needs_review'
                              )
                                command({
                                  expectedStatus: status,
                                  id: run().id,
                                  ...(status === 'needs_review' && run().workflow
                                    ? { reviewConfirmed: true }
                                    : {}),
                                  type: 'retryRun',
                                });
                            }}
                          >
                            {copy().retry}
                          </Button>
                        </Show>
                      </div>
                    </div>
                  </Show>
                  <Show when={run().status === 'waiting_user' && newestQuestion()}>
                    {(question) => (
                      <RunAnswer
                        locale={props.state.locale}
                        question={question().prompt}
                        onAnswer={async (answer) => {
                          try {
                            await props.client.command({ answer, id: run().id, type: 'answerRun' });
                            return true;
                          } catch {
                            props.error();
                            return false;
                          }
                        }}
                        onOpenBrowser={() =>
                          request({ botId: props.agent.id, panel: 'browser', type: 'openPanel' })
                        }
                      />
                    )}
                  </Show>
                </>
              )}
            </Show>
          </>
        }
        composerStatus={
          <>
            <Show when={attaching() ? ('attaching' as const) : attachmentNotice()}>
              {(notice) => (
                <div
                  class="composer-notice panabot-run-notice panabot-attachment-notice"
                  role="status"
                >
                  {copy()[notice()]}
                </div>
              )}
            </Show>
            <Show when={activity()}>
              <div class="panabot-tool-badge panabot-activity" role="status">
                <AgentPortrait
                  class="panabot-group-avatar"
                  mood="working"
                  portrait={props.agent.portrait}
                  seed={props.agent.id}
                />
                <span aria-hidden="true" class="panabot-tool-badge-dot" />
                <span>{copy()[activity()!]}</span>
              </div>
            </Show>
            <Show when={activeTool()}>
              {(tool) => (
                <div class="panabot-tool-badge" dir="ltr" role="status">
                  <span aria-hidden="true" class="panabot-tool-badge-dot" />
                  <code class="panabot-tool-badge-name">{tool()}</code>
                </div>
              )}
            </Show>
            <Show when={threadVisuals().length > 0}>
              <div class="panabot-chat-visuals">
                <For each={threadVisuals().slice(0, 3)}>
                  {(visual) => (
                    <article class="panabot-studio-card">
                      <header class="panabot-studio-card-head">
                        <strong dir="auto">{visual.title}</strong>
                      </header>
                      <VisualFrame
                        height={Math.min(Math.max(visual.height ?? 260, 160), 520)}
                        html={visual.html}
                        title={visual.title}
                      />
                    </article>
                  )}
                </For>
              </div>
            </Show>
            <Show when={!props.agent.archived && visibleRuns().length > 0}>
              <div class="panabot-side-question">
                <Button
                  size="sm"
                  type="button"
                  variant="ghost"
                  onClick={() => setSideOpen((v) => !v)}
                >
                  {props.state.locale.startsWith('fa')
                    ? sideOpen()
                      ? 'بستن سوال جانبی'
                      : 'سوال جانبی بدون تغییر گفتگو'
                    : props.state.locale.startsWith('fr')
                      ? sideOpen()
                        ? 'Masquer la question annexe'
                        : 'Question annexe sans modifier le fil'
                      : sideOpen()
                        ? 'Hide side question'
                        : 'Ask side question'}
                </Button>
                <Show when={sideOpen()}>
                  <form
                    class="panabot-studio-inline-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void askSide();
                    }}
                  >
                    <Input
                      dir="auto"
                      value={sideInput()}
                      placeholder={
                        props.state.locale.startsWith('fa')
                          ? 'سوال سریع درباره همین گفتگو...'
                          : props.state.locale.startsWith('fr')
                            ? 'Question rapide sur cette conversation...'
                            : 'Quick side question about this thread...'
                      }
                      onValueChange={setSideInput}
                    />
                    <Button disabled={sideBusy() || !sideInput().trim()} size="sm" type="submit">
                      {copy().answer}
                    </Button>
                  </form>
                  <Show when={sideAnswer()}>
                    {(ans) => (
                      <div class="panabot-side-answer" dir="auto">
                        {ans()}
                      </div>
                    )}
                  </Show>
                </Show>
              </div>
            </Show>
            <Show when={remembering() || memoryNotice() || latest()?.memorySaved}>
              <div class="composer-notice panabot-run-notice" role="status">
                <span class="panabot-run-notice-message">
                  {remembering() ? copy().memorySaving : copy()[memoryNotice() ?? 'memorySaved']}
                </span>
              </div>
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
        onRemoveAttachment={(file) => {
          setAttachmentNotice(undefined);
          props.updateDraft(props.draftKey, (current) => ({
            ...current,
            files: current.files.filter(({ id }) => id !== file.id),
          }));
        }}
        onStop={() => {
          const run = activeRun();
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
            <Show when={item().dataUrl}>
              {(src) => <img alt={item().name} class="panabot-preview-image" src={src()} />}
            </Show>
            <pre>{item().text}</pre>
          </section>
        )}
      </Show>
    </section>
  );
}
