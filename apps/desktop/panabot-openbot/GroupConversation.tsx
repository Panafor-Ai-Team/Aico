import { Button, Textarea } from '@openbot/ui';
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';

import type { PanabotParityState } from '../src/common/panabot/contracts';
import { AgentPortrait } from './AgentPortrait';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';
import { runReasonLabel } from './presentation';

interface GroupCopy {
  back: string;
  emptyGroups: string;
  emptyMessages: string;
  manageGroups: string;
  membersPrefix: string;
  noActiveMembers: string;
  placeholder: string;
  queued: string;
  retry: string;
  running: string;
  send: string;
  sendFailed: string;
  stop: string;
  thinking: string;
  title: string;
  userLabel: string;
  usingTool: string;
}

function groupCopy(locale: string): GroupCopy {
  if (locale.startsWith('fa')) {
    return {
      back: 'بازگشت به گفتگو',
      emptyGroups: 'هنوز گروهی نساخته‌اید. برای ساخت گروه چندایجنتی روی «مدیریت گروه‌ها» بزنید.',
      emptyMessages: 'هنوز پیامی در این گروه ارسال نشده است.',
      manageGroups: 'مدیریت گروه‌ها',
      membersPrefix: 'اعضا:',
      noActiveMembers:
        'هیچ ایجنت فعالی در این گروه وجود ندارد. از «مدیریت گروه‌ها» اعضا را بررسی کنید.',
      placeholder: 'پیام برای همه اعضای گروه...',
      queued: 'در صف انتظار...',
      retry: 'تلاش مجدد',
      running: 'در حال اجرا...',
      send: 'ارسال به گروه',
      sendFailed: 'ارسال پیام به گروه ناموفق بود. لطفاً دوباره تلاش کنید.',
      stop: 'توقف',
      thinking: 'در حال تحلیل و آماده‌سازی پاسخ...',
      title: 'گفتگوی گروهی چندایجنتی',
      userLabel: 'شما',
      usingTool: 'در حال اجرای ابزار',
    };
  }
  if (locale.startsWith('fr')) {
    return {
      back: 'Retour à la discussion',
      emptyGroups: 'Aucun groupe créé. Cliquez sur « Gérer les groupes » pour en créer un.',
      emptyMessages: 'Aucun message dans ce groupe pour le moment.',
      manageGroups: 'Gérer les groupes',
      membersPrefix: 'Membres :',
      noActiveMembers: 'Aucun agent actif dans ce groupe.',
      placeholder: 'Message pour tous les membres du groupe...',
      queued: 'En attente...',
      retry: 'Réessayer',
      running: 'En cours...',
      send: 'Envoyer au groupe',
      sendFailed: 'Impossible d’envoyer le message au groupe. Réessayez.',
      stop: 'Arrêter',
      thinking: 'Réflexion et préparation de la réponse...',
      title: 'Discussion de groupe multi-agents',
      userLabel: 'Vous',
      usingTool: 'Exécution de l’outil',
    };
  }
  return {
    back: 'Back to Chat',
    emptyGroups: 'No groups yet. Click "Manage Groups" to create a multi-agent team.',
    emptyMessages: 'No messages in this group yet.',
    manageGroups: 'Manage Groups',
    membersPrefix: 'Members:',
    noActiveMembers: 'No active agents in this group. Update members in Manage Groups.',
    placeholder: 'Send a prompt to all agents in this group...',
    queued: 'Queued...',
    retry: 'Retry',
    running: 'Running...',
    send: 'Send to Group',
    sendFailed: 'Could not send prompt to the group. Please try again.',
    stop: 'Stop',
    thinking: 'Thinking and preparing response...',
    title: 'Multi-Agent Group Chat',
    userLabel: 'You',
    usingTool: 'Running tool',
  };
}

function formatElapsed(startedAt: number, now: number): string {
  const totalSeconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function GroupConversation(props: {
  client: WorkspaceClient;
  close: () => void;
  openManageGroups: () => void;
  state: EmbeddedWorkspace;
}) {
  const copy = () => groupCopy(props.state.locale);
  const groups = createMemo(() => props.state.snapshot.groups);
  const [selectedId, setSelectedId] = createSignal<string>();
  const [draft, setDraft] = createSignal('');
  const [sending, setSending] = createSignal(false);
  const [sendError, setSendError] = createSignal<string>();
  const [messages, setMessages] = createSignal<NonNullable<PanabotParityState['channelMessages']>>(
    [],
  );
  const [now, setNow] = createSignal(Date.now());
  let feedEl: HTMLDivElement | undefined;

  const activeGroup = createMemo(() => groups().find((g) => g.id === selectedId()) ?? groups()[0]);
  const botsById = createMemo(() => new Map(props.state.snapshot.bots.map((bot) => [bot.id, bot])));
  const activeRuns = createMemo(() => {
    const group = activeGroup();
    if (!group) return [];
    return props.state.snapshot.runs.filter(
      (r) => r.groupId === group.id && (r.status === 'queued' || r.status === 'running'),
    );
  });
  const activeBotIds = createMemo(() => new Set(activeRuns().map((r) => r.botId)));
  const latestGroupRun = createMemo(() => {
    const group = activeGroup();
    if (!group) return undefined;
    return props.state.snapshot.runs.find((r) => r.groupId === group.id);
  });
  const failedRun = createMemo(() => {
    if (activeRuns().length > 0) return undefined;
    const latest = latestGroupRun();
    if (!latest) return undefined;
    return ['blocked', 'failed', 'paused', 'needs_review'].includes(latest.status)
      ? latest
      : undefined;
  });

  createEffect(
    () => activeRuns().length > 0,
    (running) => {
      if (!running) return;
      setNow(Date.now());
      const timer = window.setInterval(() => setNow(Date.now()), 1000);
      return () => window.clearInterval(timer);
    },
  );

  const groupRunSignature = createMemo(() => {
    const group = activeGroup();
    if (!group) return '';
    const runs = props.state.snapshot.runs
      .filter((r) => r.groupId === group.id)
      .map((r) => `${r.id}:${r.status}`)
      .join(',');
    return `${group.id}|${runs}`;
  });

  let alive = true;
  onCleanup(() => {
    alive = false;
  });

  createEffect(groupRunSignature, (sig) => {
    if (!sig) {
      setMessages([]);
      return;
    }
    const groupId = sig.split('|')[0]!;
    let cancelled = false;
    void props.client
      .request<PanabotParityState | null>({ includeMemories: false, type: 'parityState' })
      .then((parity) => {
        if (cancelled || !alive || !parity) return;
        setMessages((parity.channelMessages ?? []).filter((m) => m.groupId === groupId));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  });

  createEffect(
    () => [
      messages().length,
      activeRuns().length,
      props.client.progress()?.text.length ?? 0,
      props.client.progress()?.activeTool ?? '',
    ],
    () => {
      if (!feedEl) return;
      requestAnimationFrame(() => {
        if (feedEl) feedEl.scrollTop = feedEl.scrollHeight;
      });
    },
  );

  async function dispatchGroupPrompt(prompt: string, clearDraft: boolean) {
    const group = activeGroup();
    const cleaned = prompt.trim();
    if (!group || !cleaned || sending()) return;
    const leadBotId = group.botIds.find((id) => {
      const bot = botsById().get(id);
      return bot && !bot.archived;
    });
    if (!leadBotId) {
      setSendError(copy().noActiveMembers);
      return;
    }
    setSending(true);
    setSendError(undefined);
    try {
      await props.client.command({
        botId: leadBotId,
        groupId: group.id,
        prompt: cleaned,
        type: 'startRun',
      });
      if (clearDraft) setDraft('');
    } catch (error) {
      if (alive) {
        const code = error instanceof Error ? error.message : '';
        const mapped =
          (props.state.wallet.organizationId
            ? props.state.organizationReasonLabels[code]
            : undefined) ?? props.state.reasonLabels[code];
        setSendError(mapped || copy().sendFailed);
      }
    } finally {
      if (alive) setSending(false);
    }
  }

  async function sendToGroup() {
    await dispatchGroupPrompt(draft(), true);
  }

  return (
    <section class="panabot-studio panabot-group-view">
      <header class="panabot-studio-header">
        <div>
          <h2>{copy().title}</h2>
        </div>
        <div class="panabot-studio-actions">
          <Button size="sm" variant="outline" onClick={props.openManageGroups}>
            {copy().manageGroups}
          </Button>
          <Button size="sm" variant="ghost" onClick={props.close}>
            {copy().back}
          </Button>
        </div>
      </header>

      <Show
        when={activeGroup()}
        fallback={
          <div class="panabot-studio-section panabot-group-empty-state">
            <p class="panabot-studio-muted">{copy().emptyGroups}</p>
            <div>
              <Button size="sm" variant="outline" onClick={props.openManageGroups}>
                {copy().manageGroups}
              </Button>
            </div>
          </div>
        }
      >
        {(group) => (
          <>
            <nav class="panabot-studio-tabs" role="tablist">
              <For each={groups()}>
                {(g) => (
                  <button
                    aria-selected={g.id === group().id}
                    class="panabot-studio-tab"
                    data-active={g.id === group().id ? '' : undefined}
                    role="tab"
                    type="button"
                    onClick={() => setSelectedId(g.id)}
                  >
                    {g.name}
                  </button>
                )}
              </For>
            </nav>

            <div class="panabot-studio-section panabot-group-stage">
              <div class="panabot-group-members">
                <span class="panabot-studio-muted">{copy().membersPrefix}</span>
                <For each={group().botIds}>
                  {(id) => {
                    const memberBot = () => botsById().get(id);
                    return (
                      <span
                        class="panabot-group-chip"
                        data-busy={activeBotIds().has(id) ? '' : undefined}
                        dir="auto"
                      >
                        <Show when={activeBotIds().has(id)}>
                          <span aria-hidden="true" class="panabot-group-dot" />
                        </Show>
                        <AgentPortrait
                          class="panabot-group-avatar"
                          mood={activeBotIds().has(id) ? 'working' : 'idle'}
                          portrait={memberBot()?.portrait}
                          seed={id}
                        />
                        {memberBot()?.name ?? id}
                      </span>
                    );
                  }}
                </For>
                <Show when={activeRuns().length > 0}>
                  <span class="panabot-group-live">
                    <span aria-hidden="true" class="panabot-group-dot" />
                    <span>{copy().running}</span>
                    <bdi class="panabot-group-elapsed" dir="ltr">
                      {formatElapsed(activeRuns()[0]!.createdAt, now())}
                    </bdi>
                  </span>
                </Show>
              </div>

              <div class="panabot-group-feed" ref={(el) => (feedEl = el)}>
                <Show
                  when={messages().length > 0 || activeRuns().length > 0}
                  fallback={
                    <div class="panabot-group-feed-empty">
                      <p class="panabot-studio-muted">{copy().emptyMessages}</p>
                    </div>
                  }
                >
                  <For each={messages()}>
                    {(msg) => (
                      <article
                        class="panabot-group-message"
                        data-sender={msg.senderKind === 'user' ? 'user' : 'agent'}
                      >
                        <header class="panabot-studio-card-head">
                          <div class="panabot-group-live-head">
                            <Show when={msg.senderKind === 'agent'}>
                              <AgentPortrait
                                class="panabot-group-avatar"
                                mood="idle"
                                portrait={botsById().get(msg.senderId)?.portrait}
                                seed={msg.senderId}
                              />
                            </Show>
                            <strong dir="auto">
                              {msg.senderKind === 'user' ? copy().userLabel : msg.senderName}
                            </strong>
                          </div>
                          <span class="panabot-studio-muted">
                            <bdi dir="ltr">{new Date(msg.createdAt).toLocaleTimeString()}</bdi>
                          </span>
                        </header>
                        <div class="panabot-group-message-body" dir="auto">
                          {msg.content}
                        </div>
                      </article>
                    )}
                  </For>

                  <For each={activeRuns()}>
                    {(run) => {
                      const agentName = () => botsById().get(run.botId)?.name ?? run.botId;
                      const live = () => {
                        const p = props.client.progress();
                        return p && p.id === run.id ? p : null;
                      };
                      return (
                        <article
                          class="panabot-group-message panabot-group-live-card"
                          data-sender="agent"
                          role="status"
                        >
                          <header class="panabot-studio-card-head">
                            <div class="panabot-group-live-head">
                              <span aria-hidden="true" class="panabot-group-dot" />
                              <AgentPortrait
                                class="panabot-group-avatar"
                                mood="working"
                                portrait={botsById().get(run.botId)?.portrait}
                                seed={run.botId}
                              />
                              <strong dir="auto">{agentName()}</strong>
                              <span class="panabot-studio-muted">
                                {run.status === 'queued' ? copy().queued : copy().running}
                              </span>
                            </div>
                            <div class="panabot-group-live-meta">
                              <bdi class="panabot-group-elapsed" dir="ltr">
                                {formatElapsed(run.createdAt, now())}
                              </bdi>
                              <Button
                                size="xs"
                                type="button"
                                variant="ghost"
                                onClick={() =>
                                  void props.client.command({ id: run.id, type: 'cancelRun' })
                                }
                              >
                                {copy().stop}
                              </Button>
                            </div>
                          </header>

                          <Show when={live()?.activeTool}>
                            {(tool) => (
                              <div class="panabot-tool-badge panabot-group-tool-pill" dir="ltr">
                                <span aria-hidden="true" class="panabot-tool-badge-dot" />
                                <code class="panabot-tool-badge-name">{tool()}</code>
                              </div>
                            )}
                          </Show>

                          <Show
                            when={live()?.text.trim()}
                            fallback={
                              <div class="panabot-group-thinking">
                                <span aria-hidden="true" class="panabot-typing-dots">
                                  <span />
                                  <span />
                                  <span />
                                </span>
                                <span class="panabot-studio-muted">
                                  {live()?.activeTool ? copy().usingTool : copy().thinking}
                                </span>
                              </div>
                            }
                          >
                            {(partial) => (
                              <div class="panabot-group-message-body" dir="auto">
                                {partial()}
                                <span aria-hidden="true" class="panabot-stream-caret" />
                              </div>
                            )}
                          </Show>
                        </article>
                      );
                    }}
                  </For>
                </Show>
              </div>

              <Show when={sendError()}>
                {(err) => (
                  <div class="composer-notice panabot-run-notice" role="alert">
                    <div class="panabot-run-notice-message">
                      <span>{err()}</span>
                    </div>
                  </div>
                )}
              </Show>

              <Show when={failedRun()}>
                {(run) => (
                  <div class="composer-notice panabot-run-notice" role="status">
                    <div class="panabot-run-notice-message">
                      <span>
                        {runReasonLabel(props.state, run()) ?? run().reason ?? copy().retry}
                      </span>
                    </div>
                    <div class="panabot-run-notice-actions">
                      <Button
                        disabled={sending()}
                        size="sm"
                        type="button"
                        variant="ghost"
                        onClick={() => void dispatchGroupPrompt(run().prompt, false)}
                      >
                        {copy().retry}
                      </Button>
                    </div>
                  </div>
                )}
              </Show>

              <form
                class="panabot-group-composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendToGroup();
                }}
              >
                <Textarea
                  dir="auto"
                  maxlength={32_000}
                  placeholder={copy().placeholder}
                  rows={1}
                  value={draft()}
                  onValueChange={setDraft}
                  onKeyDown={(e: KeyboardEvent) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                      e.preventDefault();
                      void sendToGroup();
                    }
                  }}
                />
                <Button
                  size="sm"
                  type="submit"
                  disabled={
                    sending() ||
                    !draft().trim() ||
                    !group().botIds.some((id) => {
                      const bot = botsById().get(id);
                      return bot && !bot.archived;
                    })
                  }
                >
                  {copy().send}
                </Button>
              </form>
            </div>
          </>
        )}
      </Show>
    </section>
  );
}
