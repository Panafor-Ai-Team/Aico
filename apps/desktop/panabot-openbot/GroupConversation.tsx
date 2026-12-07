import { Button, Textarea } from '@openbot/ui';
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';

import type { PanabotParityState } from '../src/common/panabot/contracts';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';

interface GroupCopy {
  back: string;
  emptyGroups: string;
  emptyMessages: string;
  manageGroups: string;
  membersPrefix: string;
  placeholder: string;
  running: string;
  send: string;
  title: string;
  userLabel: string;
}

function groupCopy(locale: string): GroupCopy {
  if (locale.startsWith('fa')) {
    return {
      back: 'بازگشت به گفتگو',
      emptyGroups: 'هنوز گروهی نساخته‌اید. برای ساخت گروه چندایجنتی روی «مدیریت گروه‌ها» بزنید.',
      emptyMessages: 'هنوز پیامی در این گروه ارسال نشده است.',
      manageGroups: 'مدیریت گروه‌ها',
      membersPrefix: 'اعضا:',
      placeholder: 'پیام برای همه اعضای گروه...',
      running: 'در حال اجرا...',
      send: 'ارسال به گروه',
      title: 'گفتگوی گروهی چندایجنتی',
      userLabel: 'شما',
    };
  }
  if (locale.startsWith('fr')) {
    return {
      back: 'Retour à la discussion',
      emptyGroups: 'Aucun groupe créé. Cliquez sur « Gérer les groupes » pour en créer un.',
      emptyMessages: 'Aucun message dans ce groupe pour le moment.',
      manageGroups: 'Gérer les groupes',
      membersPrefix: 'Membres :',
      placeholder: 'Message pour tous les membres du groupe...',
      running: 'En cours...',
      send: 'Envoyer au groupe',
      title: 'Discussion de groupe multi-agents',
      userLabel: 'Vous',
    };
  }
  return {
    back: 'Back to Chat',
    emptyGroups: 'No groups yet. Click "Manage Groups" to create a multi-agent team.',
    emptyMessages: 'No messages in this group yet.',
    manageGroups: 'Manage Groups',
    membersPrefix: 'Members:',
    placeholder: 'Send a prompt to all agents in this group...',
    running: 'Running...',
    send: 'Send to Group',
    title: 'Multi-Agent Group Chat',
    userLabel: 'You',
  };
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
  const [messages, setMessages] = createSignal<NonNullable<PanabotParityState['channelMessages']>>(
    [],
  );

  const activeGroup = createMemo(() => groups().find((g) => g.id === selectedId()) ?? groups()[0]);
  const botsById = createMemo(() => new Map(props.state.snapshot.bots.map((bot) => [bot.id, bot])));
  const activeRuns = createMemo(() => {
    const group = activeGroup();
    if (!group) return [];
    return props.state.snapshot.runs.filter(
      (r) => r.groupId === group.id && (r.status === 'queued' || r.status === 'running'),
    );
  });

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
      .request<PanabotParityState | null>({ type: 'parityState' })
      .then((parity) => {
        if (cancelled || !alive || !parity) return;
        setMessages((parity.channelMessages ?? []).filter((m) => m.groupId === groupId));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  });

  async function sendToGroup() {
    const group = activeGroup();
    const prompt = draft().trim();
    if (!group || !prompt || sending()) return;
    const leadBotId = group.botIds.find((id) => {
      const bot = botsById().get(id);
      return bot && !bot.archived;
    });
    if (!leadBotId) return;
    setSending(true);
    try {
      await props.client.command({
        botId: leadBotId,
        groupId: group.id,
        prompt,
        type: 'startRun',
      });
      setDraft('');
    } finally {
      if (alive) setSending(false);
    }
  }

  return (
    <section class="panabot-studio">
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
                  {(id) => (
                    <span class="panabot-group-chip" dir="auto">
                      {botsById().get(id)?.name ?? id}
                    </span>
                  )}
                </For>
                <Show when={activeRuns().length > 0}>
                  <span class="panabot-group-live">{copy().running}</span>
                </Show>
              </div>

              <div class="panabot-group-feed">
                <Show
                  when={messages().length > 0}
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
                          <strong dir="auto">
                            {msg.senderKind === 'user' ? copy().userLabel : msg.senderName}
                          </strong>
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
                </Show>
              </div>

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
