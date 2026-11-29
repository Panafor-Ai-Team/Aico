import '../src/renderer/src/styles.css';
import './vazirmatn/font-face.css';
import './embed.css';

import { loadLocale, type TranslatedLocale } from '@openbot/i18n';
import { Button, Input, toast, Toaster } from '@openbot/ui';
import { MAIN_THREAD_ID } from '@openbot/ui/features/conversation/threads/thread-types';
import { Sidebar } from '@openbot/ui/features/sidebar/Sidebar';
import {
  PageRail,
  type PageRailPage,
  type PageRailPinnablePage,
} from '@openbot/ui/features/window/PageRail';
import { TextProvider } from '@openbot/ui/text';
import { render } from '@solidjs/web';
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';

import type { PanabotBot, PanabotRun } from '../src/common/panabot/contracts';
import { connectWorkspace, type WorkspaceClient } from './client';
import type { EmbeddedWorkspace, WorkspacePanel } from './contract';
import { Conversation, type Draft } from './Conversation';
import { CrmView } from './CrmView';
import { FilesView } from './FilesView';
import { labelsFor, persianUpstreamText } from './labels';
import { agentProfile, threadItem } from './presentation';
import { ScheduleView } from './ScheduleView';
import { TasksView } from './TasksView';
import { WorkflowView } from './WorkflowView';
import { Editor, WorkspaceDialog } from './WorkspaceEditors';

const emptyDraft: Draft = { files: [], text: '' };
const initialPins: PageRailPinnablePage[] = ['tasks', 'library', 'workflows', 'schedule', 'crm'];
type WorkspaceView = Extract<
  PageRailPage,
  'agents' | 'crm' | 'library' | 'schedule' | 'tasks' | 'workflows'
>;

function Workspace(props: { state: EmbeddedWorkspace; client: WorkspaceClient }) {
  const copy = () => labelsFor(props.state.locale);
  const [page, setPage] = createSignal<WorkspaceView>('agents');
  const [dialog, setDialog] = createSignal<
    'settings' | 'search' | 'new-agent' | 'edit-agent' | 'new-thread'
  >();
  const [search, setSearch] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [archived, setArchived] = createSignal(false);
  const [compact, setCompact] = createSignal(false);
  const [pinned, setPinned] = createSignal(initialPins);
  const [agentId, setAgentId] = createSignal<string>();
  const [activeThreads, setActiveThreads] = createSignal<Record<string, string>>({});
  const [drafts, setDrafts] = createSignal<Record<string, Draft>>({});
  const [focusRun, setFocusRun] = createSignal<{ messageId: string; nonce: number }>();
  const allAgents = createMemo(() => props.state.snapshot.bots);
  const agents = createMemo(() => allAgents().filter((bot) => bot.archived === archived()));
  const selected = createMemo(() => agents().find(({ id }) => id === agentId()) ?? agents()[0]);
  const subscribers = createMemo(() => agents().map(agentProfile));
  const currentThread = () => activeThreads()[selected()?.id ?? ''] ?? MAIN_THREAD_ID;
  const draftKey = () => selected()?.id + '/' + currentThread();
  const threads = (botId: string) =>
    props.state.snapshot.threads
      .filter((item) => item.botId === botId)
      .map((item) => threadItem(item, props.state.snapshot.runs));
  const failed = () => toast.error(copy().error);
  const request = (action: Parameters<WorkspaceClient['request']>[0]) =>
    void props.client.request(action).catch(failed);
  const openPanel = (panel: WorkspacePanel) => request({ panel, type: 'openPanel' });

  function selectAgent(id: string) {
    setAgentId(id);
    setFocusRun(undefined);
    setPage('agents');
  }

  function selectThread(id: string, threadId: string) {
    selectAgent(id);
    setActiveThreads((current) => ({ ...current, [id]: threadId }));
  }

  function openRun(run: PanabotRun) {
    const bot = allAgents().find(({ id }) => id === run.botId);
    if (!bot) return;
    setArchived(bot.archived);
    selectThread(bot.id, run.threadId ?? MAIN_THREAD_ID);
    setFocusRun({ messageId: run.id + '-prompt', nonce: Date.now() });
  }

  function setArchive(bot: PanabotBot, archive: boolean) {
    void props.client
      .command({
        archived: archive,
        expectedRevision: bot.revision,
        id: bot.id,
        type: 'archiveBot',
      })
      .then(() => setDialog(undefined))
      .catch(failed);
  }

  async function save(name: string, instructions: string, model: string) {
    if (busy()) return;
    const action = dialog();
    const bot = selected();
    if (action === 'new-thread' && !bot) return;
    setBusy(true);
    try {
      if (action === 'new-thread' && bot) {
        const ids = new Set(props.state.snapshot.threads.map(({ id }) => id));
        const snapshot = await props.client.command({ botId: bot.id, name, type: 'saveThread' });
        const thread = snapshot.threads.find((item) => item.botId === bot.id && !ids.has(item.id));
        if (thread) selectThread(bot.id, thread.id);
      } else {
        const current = action === 'edit-agent' ? bot : undefined;
        const old = new Set(allAgents().map(({ id }) => id));
        const snapshot = await props.client.command({
          ...(current && { expectedRevision: current.revision, id: current.id }),
          instructions,
          model,
          name,
          type: 'saveBot',
        });
        const id = current?.id ?? snapshot.bots.find((item) => !old.has(item.id))?.id;
        if (id) {
          setArchived(false);
          selectAgent(id);
        }
      }
      setDialog(undefined);
    } catch {
      failed();
    } finally {
      setBusy(false);
    }
  }

  const modelOptions = () => {
    const choices = props.state.models;
    const model = dialog() === 'edit-agent' ? selected()?.model : props.state.defaultModel;
    return model && !choices.some(({ id }) => id === model)
      ? [{ id: model, label: model }, ...choices]
      : choices;
  };
  const newThread = () => setDialog('new-thread');

  return (
    <div
      class="app-frame app-frame-with-server-rail panabot-embed"
      data-window-page={page()}
      style={{
        '--left-panel-width': compact() ? '54px' : 'clamp(182px, 27vw, 278px)',
      }}
    >
      <PageRail
        current={page()}
        help={undefined}
        hidden={false}
        pinned={pinned()}
        usageRows={[]}
        onAgents={() => setPage('agents')}
        onCrm={() => setPage('crm')}
        onLibrary={() => setPage('library')}
        onMarketplace={() => openPanel('integrations')}
        onSchedule={() => setPage('schedule')}
        onSettings={() => setDialog('settings')}
        onTasks={() => setPage('tasks')}
        onWorkflows={() => setPage('workflows')}
        onPinChange={(id, pin) =>
          setPinned((current) =>
            pin ? [...new Set([...current, id])] : current.filter((item) => item !== id),
          )
        }
        onUsage={() =>
          props.state.canOpenWallet ? request({ type: 'openWallet' }) : setDialog('settings')
        }
      />
      <Sidebar
        marketplaceSupported
        activeAgentId={selected()?.id ?? ''}
        activeDirectMemberId={null}
        agentMoods={{}}
        agentStates={{}}
        agents={subscribers()}
        collapsedSectionIds={[]}
        compact={compact()}
        createSupported={!archived()}
        deleteSupported={false}
        directThreads={[]}
        foldersSupported={false}
        layoutMutable={false}
        people={[]}
        peopleOrder={[]}
        pinnedItems={[]}
        serverName={props.state.workspace}
        showPeople={false}
        agentThreads={{
          load: () => undefined,
          onNew: (id) => {
            selectAgent(id);
            newThread();
          },
          onOpen: selectThread,
          openId: (id) => activeThreads()[id],
          threads,
        }}
        layout={{
          agentAssignments: {},
          agentOrder: [],
          order: ['unassigned', 'people'],
          revision: 0,
          sections: [],
        }}
        onCollapse={() => setCompact(true)}
        onCreateAgent={() => setDialog('new-agent')}
        onDeleteAgent={async () => undefined}
        onExpand={() => setCompact(false)}
        onMutateLayout={async () => undefined}
        onOpenMarketplace={() => openPanel('integrations')}
        onPin={() => undefined}
        onReorderPeople={() => undefined}
        onReorderPinned={() => undefined}
        onSelectAgent={selectAgent}
        onSelectPerson={() => undefined}
        onToggleSection={() => undefined}
        onUnpin={() => undefined}
        onEditAgent={(id) => {
          selectAgent(id);
          setDialog('edit-agent');
        }}
        onOpenSearch={() => {
          setSearch('');
          setDialog('search');
        }}
      />
      <main class="panabot-workspace-content">
        <Show when={page() === 'tasks'}>
          <TasksView openRun={openRun} request={props.client.request} state={props.state} />
        </Show>
        <Show when={page() === 'library'}>
          <FilesView request={props.client.request} state={props.state} />
        </Show>
        <Show when={page() === 'crm'}>
          <CrmView request={props.client.request} state={props.state} />
        </Show>
        <Show when={page() === 'schedule'}>
          <ScheduleView
            client={props.client}
            error={failed}
            openAgent={selectAgent}
            state={props.state}
          />
        </Show>
        <Show when={page() === 'workflows'}>
          <WorkflowView openRun={openRun} request={props.client.request} state={props.state} />
        </Show>
        <Show when={page() === 'agents'}>
          <Show
            when={selected()}
            fallback={
              <section class="conversation-panel panabot-no-agent">
                <Button
                  onClick={() => {
                    setArchived(false);
                    setDialog('new-agent');
                  }}
                >
                  {copy().newAgent}
                </Button>
              </section>
            }
          >
            {(bot) => (
              <Conversation
                agent={bot()}
                agents={subscribers()}
                client={props.client}
                draft={drafts()[draftKey()] ?? emptyDraft}
                draftKey={draftKey()}
                edit={() => setDialog('edit-agent')}
                error={failed}
                focusRun={focusRun()}
                newThread={newThread}
                selectThread={(threadId) => selectThread(bot().id, threadId)}
                state={props.state}
                threadId={currentThread()}
                threads={threads(bot().id)}
                updateDraft={(key, update) => {
                  setDrafts((current) => ({
                    ...current,
                    [key]: update(current[key] ?? emptyDraft),
                  }));
                }}
              />
            )}
          </Show>
        </Show>
      </main>
      <Show when={dialog() === 'settings'}>
        <WorkspaceDialog close={() => setDialog(undefined)} title={copy().settings}>
          <div class="panabot-shortcuts">
            <For each={['browser', 'device', 'groups', 'skills', 'integrations'] as const}>
              {(panel) => (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setDialog(undefined);
                    openPanel(panel);
                  }}
                >
                  {copy()[panel]}
                </Button>
              )}
            </For>
            <Button
              aria-pressed={archived() ? 'true' : 'false'}
              variant="ghost"
              onClick={() => {
                setArchived((current) => !current);
                setPage('agents');
                setDialog(undefined);
              }}
            >
              {copy().archived}
            </Button>
            <Show when={props.state.canOpenWallet}>
              <Button variant="ghost" onClick={() => request({ type: 'openWallet' })}>
                {copy().openWallet}
              </Button>
            </Show>
          </div>
        </WorkspaceDialog>
      </Show>
      <Show when={dialog() === 'search'}>
        <WorkspaceDialog close={() => setDialog(undefined)} title={copy().search}>
          <Input
            aria-label={copy().search}
            onInput={(event) => setSearch(event.currentTarget.value)}
          />
          <div class="panabot-shortcuts">
            <For
              each={agents().filter((bot) =>
                bot.name.toLowerCase().includes(search().toLowerCase()),
              )}
            >
              {(bot) => (
                <Button
                  variant="ghost"
                  onClick={() => {
                    selectAgent(bot.id);
                    setDialog(undefined);
                  }}
                >
                  {bot.name}
                </Button>
              )}
            </For>
          </div>
        </WorkspaceDialog>
      </Show>
      <Show when={dialog() && ['edit-agent', 'new-agent', 'new-thread'].includes(dialog()!)}>
        <Editor
          busy={busy()}
          cancelLabel={copy().cancel}
          close={() => setDialog(undefined)}
          initialInstructions={dialog() === 'edit-agent' ? selected()?.instructions : undefined}
          initialModel={dialog() === 'edit-agent' ? selected()?.model : props.state.defaultModel}
          initialName={dialog() === 'edit-agent' ? selected()?.name : undefined}
          instructionsLabel={copy().instructions}
          modelLabel={copy().model}
          models={dialog() === 'new-thread' ? undefined : modelOptions()}
          nameLabel={copy().name}
          saveLabel={copy().save}
          footer={
            <Show when={dialog() === 'edit-agent' && selected()}>
              {(bot) => (
                <Button variant="ghost" onClick={() => setArchive(bot(), !bot().archived)}>
                  {bot().archived ? copy().restore : copy().archive}
                </Button>
              )}
            </Show>
          }
          title={
            dialog() === 'new-thread'
              ? copy().newThread
              : dialog() === 'edit-agent'
                ? copy().edit
                : copy().newAgent
          }
          onSave={(name, instructions, model) => void save(name, instructions, model)}
        />
      </Show>
      <Toaster />
    </div>
  );
}

function App() {
  const client = connectWorkspace();
  const [locale, setLocale] = createSignal<TranslatedLocale>('en');
  createEffect(
    () => ({ dark: client.state()?.dark, locale: client.state()?.locale ?? 'en-US' }),
    ({ dark, locale: name }) => {
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.documentElement.dataset.openbotColorScheme = dark ? 'dark' : 'light';
      document.documentElement.dir = name.startsWith('fa') ? 'rtl' : 'ltr';
      document.documentElement.lang = name;
      const next = name.startsWith('fr') ? 'fr' : 'en';
      let cancelled = false;
      void loadLocale(next)
        .then(() => {
          if (!cancelled) setLocale(next);
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    },
  );

  return (
    <Show
      when={client.state()}
      fallback={
        <div class="panabot-start" role="status">
          PanaBot
        </div>
      }
    >
      {(state) => (
        <TextProvider
          formatLocale={state().locale}
          locale={locale()}
          overrideText={state().locale.startsWith('fa') ? persianUpstreamText : undefined}
        >
          <Workspace client={client} state={state()} />
        </TextProvider>
      )}
    </Show>
  );
}

render(() => <App />, document.getElementById('root')!);
