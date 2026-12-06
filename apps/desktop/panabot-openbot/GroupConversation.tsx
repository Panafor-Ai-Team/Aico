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
          <div class="panabot-studio-section">
            <p class="panabot-studio-muted">{copy().emptyGroups}</p>
          </div>
        }
      >
        {(group) => (
          <>
            <nav class="panabot-studio-tabs">
              <For each={groups()}>
                {(g) => (
                  <button
                    class="panabot-studio-tab"
                    data-active={g.id === group().id ? '' : undefined}
                    type="button"
                    onClick={() => setSelectedId(g.id)}
                  >
                    {g.name}
                  </button>
                )}
              </For>
            </nav>

            <div class="panabot-studio-section">
              <p class="panabot-studio-muted">
                {copy().membersPrefix}{' '}
                {group()
                  .botIds.map((id) => botsById().get(id)?.name ?? id)
                  .join(', ')}
                <Show when={activeRuns().length > 0}> — {copy().running}</Show>
              </p>

              <div class="panabot-studio-list">
                <Show
                  fallback={<p class="panabot-studio-muted">{copy().emptyMessages}</p>}
                  when={messages().length > 0}
                >
                  <For each={messages()}>
                    {(msg) => (
                      <div class="panabot-studio-card">
                        <header class="panabot-studio-card-head">
                          <strong>
                            {msg.senderKind === 'user' ? copy().userLabel : msg.senderName}
                          </strong>
                          <span class="panabot-studio-muted">
                            {new Date(msg.createdAt).toLocaleTimeString()}
                          </span>
                        </header>
                        <div dir="auto" style={{ 'white-space': 'pre-wrap' }}>
                          {msg.content}
                        </div>
                      </div>
                    )}
                  </For>
                </Show>
              </div>

              <form
                class="panabot-studio-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendToGroup();
                }}
              >
                <Textarea
                  dir="auto"
                  maxlength={32_000}
                  placeholder={copy().placeholder}
                  value={draft()}
                  onValueChange={setDraft}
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
