import '../src/renderer/src/styles.css';
import './vazirmatn/font-face.css';
import './embed.css';
import './arc-model-picker/theme.css';
import './reactGuest.css';
import './avatars/accessories.css';

import type { AvatarMood } from '@openbot/brand/bloub-avatar-motion';
import { loadLocale, type TranslatedLocale } from '@openbot/i18n';
import { Bot, Button, IconButton, Input, PanelLeft, Plug, toast, Toaster, X } from '@openbot/ui';
import { Dialog } from '@openbot/ui/complex';
import { MAIN_THREAD_ID } from '@openbot/ui/features/conversation/threads/thread-types';
import { Sidebar } from '@openbot/ui/features/sidebar/Sidebar';
import {
  PageRail,
  type PageRailPage,
  type PageRailPinnablePage,
} from '@openbot/ui/features/window/PageRail';
import { TextProvider } from '@openbot/ui/text';
import { render } from '@solidjs/web';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  onCleanup,
  Show,
} from 'solid-js';

import type { PanabotBot, PanabotRun } from '../src/common/panabot/contracts';
import { setPortraitTheme } from './AgentPortrait';
import { connectWorkspace, type WorkspaceClient } from './client';
import type { EmbeddedWorkspace, WorkspaceDraft, WorkspacePanel } from './contract';
import { Conversation } from './Conversation';
import { CrmView } from './CrmView';
import { FilesView } from './FilesView';
import { GroupConversation } from './GroupConversation';
import { labelsFor, workspaceText } from './labels';
import type { ModelSelection } from './ModelPicker';
import { agentProfile, isRunning, threadItem } from './presentation';
import { ScheduleView } from './ScheduleView';
import { sectionUpstreamText } from './sectionLabels';
import { StudioView } from './StudioView';
import { TasksView } from './TasksView';
import { WorkflowView } from './WorkflowView';
import { Editor, type EditorSubmission, WorkspaceDialog } from './WorkspaceEditors';
import { WorkspaceToolbar } from './WorkspaceToolbar';

const UsageView = lazy(() =>
  import('./UsageView').then(({ UsageView }) => ({ default: UsageView })),
);
const emptyDraft: WorkspaceDraft = { files: [], text: '' };
const pinnedPages: PageRailPinnablePage[] = [
  'tasks',
  'library',
  'workflows',
  'schedule',
  'crm',
  'usage',
];
type WorkspaceView = Extract<
  PageRailPage,
  'agents' | 'crm' | 'library' | 'schedule' | 'tasks' | 'usage' | 'workflows'
>;

type WorkspaceDialogName = 'settings' | 'search' | 'new-agent' | 'edit-agent' | 'new-thread';

function Workspace(props: { state: EmbeddedWorkspace; client: WorkspaceClient }) {
  const copy = () => labelsFor(props.state.locale);
  const [page, setPage] = createSignal<WorkspaceView>('agents');
  const [studioOpen, setStudioOpen] = createSignal(false);
  const [groupsOpen, setGroupsOpen] = createSignal(false);
  const [dialog, setDialog] = createSignal<WorkspaceDialogName>();
  const [search, setSearch] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [archived, setArchived] = createSignal(false);
  const narrowWindow = window.matchMedia('(max-width: 760px)');
  const [drawerMode, setDrawerMode] = createSignal(narrowWindow.matches);
  const resize = (event: MediaQueryListEvent) => setDrawerMode(event.matches);
  narrowWindow.addEventListener('change', resize);
  onCleanup(() => narrowWindow.removeEventListener('change', resize));
  const [drawerOpen, setDrawerOpen] = createSignal(false);
  let drawerTrigger: HTMLButtonElement | undefined;
  createEffect(drawerMode, (needed) => {
    if (!needed) setDrawerOpen(false);
  });
  const [compact, setCompact] = createSignal(false);
  const [pinnedAgents, setPinnedAgents] = createSignal<{ id: string; kind: 'agent' }[]>([]);
  const [agentId, setAgentId] = createSignal(props.state.resume?.agentId);
  const [activeThreads, setActiveThreads] = createSignal(props.state.resume?.threads ?? {});
  const [drafts, setDrafts] = createSignal(props.state.resume?.drafts ?? {});
  const [defaultModel, setDefaultModel] = createSignal<ModelSelection>();
  const [switchingWallet, setSwitchingWallet] = createSignal(false);
  const [focusRun, setFocusRun] = createSignal<{ messageId: string; nonce: number }>();
  const allAgents = createMemo(() => props.state.snapshot.bots);
  const agentMoods = createMemo(() => {
    const active = new Set(props.state.snapshot.runs.filter(isRunning).map(({ botId }) => botId));
    return Object.fromEntries(
      allAgents().map((agent) => [
        agent.id,
        agent.archived ? 'asleep' : active.has(agent.id) ? 'working' : 'idle',
      ]),
    ) as Record<string, AvatarMood>;
  });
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
  let panelTrigger: HTMLElement | undefined;
  createEffect(
    () => props.state.auxiliaryOpen,
    (open) => {
      if (!open && panelTrigger?.isConnected) {
        panelTrigger.focus({ preventScroll: true });
        panelTrigger = undefined;
      }
    },
  );

  function openPanel(panel: WorkspacePanel) {
    panelTrigger =
      document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    setDialog(undefined);
    setDrawerOpen(false);
    request({ botId: selected()?.id, panel, type: 'openPanel' });
  }

  const resume = () => ({
    agentId: selected()?.id,
    drafts: Object.fromEntries(
      Object.entries(drafts()).filter(([, draft]) => draft.files.length || draft.text),
    ),
    threads: activeThreads(),
  });

  function openConnections() {
    setDialog(undefined);
    setDrawerOpen(false);
    void props.client.request({ resume: resume(), type: 'openConnections' }).catch((error) => {
      // Opening an organization tab can disconnect the current tab's port.
      if (error.message !== 'PANABOT_UNAVAILABLE') failed();
    });
  }

  function selectWallet(organizationId: string | null) {
    if (
      switchingWallet() ||
      props.client.commandPending() ||
      organizationId === props.state.wallet.organizationId
    )
      return;
    setSwitchingWallet(true);
    void props.client
      .request({ organizationId, resume: resume(), type: 'selectWallet' })
      .then((res) => {
        if (res === null) setSwitchingWallet(false);
      })
      .catch(() => {
        setSwitchingWallet(false);
        failed();
      });
  }

  function showDialog(next: WorkspaceDialogName) {
    setDrawerOpen(false);
    setDialog(next);
  }

  function selectAgent(id: string) {
    setDrawerOpen(false);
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
      .then(() => {
        setDialog(undefined);
        if (!archive) {
          setArchived(false);
          selectAgent(bot.id);
        }
      })
      .catch(failed);
  }

  async function save({
    fallbackModel,
    instructions,
    name,
    portrait,
    selection,
    target,
  }: EditorSubmission) {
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
        if (action === 'edit-agent' && !target) return;
        const old = new Set(allAgents().map(({ id }) => id));
        const snapshot = await props.client.command({
          ...(target && { expectedRevision: target.revision, id: target.id }),
          ...(target || portrait ? { portrait } : {}),
          ...(fallbackModel !== undefined && { fallbackModel }),
          instructions,
          model: selection.model,
          name,
          reasoningEffort: selection.reasoningEffort,
          type: 'saveBot',
        });
        const id = target?.id ?? snapshot.bots.find((item) => !old.has(item.id))?.id;
        if (id) {
          setArchived(false);
          selectAgent(id);
        }
      }
      setDialog(undefined);
    } catch (error) {
      if (target && error instanceof Error && error.message.includes('PANABOT_REVISION_CONFLICT'))
        toast.error(copy().profileConflict);
      else failed();
    } finally {
      setBusy(false);
    }
  }

  const newThread = () => showDialog('new-thread');
  const roster = () => (
    <Sidebar
      activeAgentId={selected()?.id ?? ''}
      activeDirectMemberId={null}
      agentMoods={agentMoods()}
      agentStates={{}}
      agents={subscribers()}
      collapsedSectionIds={[]}
      compact={!drawerMode() && compact()}
      createSupported={!archived()}
      deleteSupported={false}
      directThreads={[]}
      foldersSupported={false}
      layoutMutable={false}
      marketplaceSupported={false}
      people={[]}
      peopleOrder={[]}
      pinnedItems={pinnedAgents()}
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
      topbarDetail={
        !drawerMode() && !compact() ? (
          <h2 class="panabot-roster-title">{copy().agents}</h2>
        ) : undefined
      }
      onCollapse={drawerMode() ? undefined : () => setCompact(true)}
      onCreateAgent={() => showDialog('new-agent')}
      onDeleteAgent={async () => undefined}
      onExpand={() => setCompact(false)}
      onMutateLayout={async () => undefined}
      onOpenMarketplace={openConnections}
      onReorderPeople={() => undefined}
      onSelectAgent={selectAgent}
      onSelectPerson={() => undefined}
      onToggleSection={() => undefined}
      onUnpin={(item) => setPinnedAgents((current) => current.filter(({ id }) => id !== item.id))}
      onEditAgent={(id) => {
        selectAgent(id);
        showDialog('edit-agent');
      }}
      onOpenSearch={() => {
        setSearch('');
        showDialog('search');
      }}
      onPin={(item) => {
        if (item.kind === 'agent')
          setPinnedAgents((current) =>
            current.some(({ id }) => id === item.id)
              ? current
              : [...current, { id: item.id, kind: 'agent' }],
          );
      }}
      onReorderPinned={(items) =>
        setPinnedAgents(
          items.flatMap((item) =>
            item.kind === 'agent' ? [{ id: item.id, kind: 'agent' as const }] : [],
          ),
        )
      }
    />
  );

  return (
    <div
      class="app-frame app-frame-with-server-rail panabot-embed"
      data-navigation={drawerMode() ? 'drawer' : 'sidebar'}
      data-roster-open={drawerMode() && drawerOpen() ? '' : undefined}
      data-window-page={page()}
      style={{
        '--left-panel-width': compact() ? '54px' : 'clamp(184px, 22vw, 260px)',
      }}
    >
      <WorkspaceToolbar
        agent={selected()}
        client={props.client}
        defaultModel={defaultModel()}
        error={failed}
        groupsOpen={groupsOpen()}
        selectWallet={selectWallet}
        setDefaultModel={setDefaultModel}
        state={props.state}
        studioOpen={studioOpen()}
        switchingWallet={switchingWallet()}
        onToggleGroups={() => {
          setStudioOpen(false);
          setGroupsOpen((v) => !v);
        }}
        onToggleStudio={() => {
          setGroupsOpen(false);
          setStudioOpen((v) => !v);
        }}
      />
      <PageRail
        revealLabels
        current={page()}
        help={undefined}
        hidden={false}
        marketplaceIcon={Plug}
        pinned={pinnedPages}
        usageRows={[]}
        server={
          <Show when={drawerMode()}>
            <Button
              aria-controls="panabot-navigation"
              aria-expanded={drawerOpen() ? 'true' : 'false'}
              aria-haspopup="dialog"
              aria-label={copy().navigation}
              class="window-rail-button panabot-navigation-toggle"
              ref={(element) => (drawerTrigger = element)}
              title={copy().navigation}
              type="button"
              variant="ghost"
              onClick={() => setDrawerOpen(true)}
            >
              <PanelLeft aria-hidden="true" />
            </Button>
          </Show>
        }
        onMarketplace={openConnections}
        onSettings={() => showDialog('settings')}
        onAgents={() => {
          setStudioOpen(false);
          setGroupsOpen(false);
          setPage('agents');
        }}
        onCrm={() => {
          setStudioOpen(false);
          setGroupsOpen(false);
          setPage('crm');
        }}
        onLibrary={() => {
          setStudioOpen(false);
          setGroupsOpen(false);
          setPage('library');
        }}
        onSchedule={() => {
          setStudioOpen(false);
          setGroupsOpen(false);
          setPage('schedule');
        }}
        onTasks={() => {
          setStudioOpen(false);
          setGroupsOpen(false);
          setPage('tasks');
        }}
        onUsage={() => {
          setStudioOpen(false);
          setGroupsOpen(false);
          setPage('usage');
        }}
        onWorkflows={() => {
          setStudioOpen(false);
          setGroupsOpen(false);
          setPage('workflows');
        }}
      />
      <Show fallback={roster()} when={drawerMode()}>
        <Show when={drawerOpen()}>
          <Dialog.Root open onOpenChange={(open) => setDrawerOpen(open)}>
            <Dialog.Portal>
              <Dialog.Overlay class="panabot-navigation-scrim" />
              <Dialog.Content
                class="panabot-navigation-drawer"
                id="panabot-navigation"
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  if (!dialog()) drawerTrigger?.focus();
                }}
              >
                <div class="panabot-dialog-heading">
                  <Dialog.Title>{copy().agents}</Dialog.Title>
                  <IconButton
                    label={copy().closeNavigation}
                    variant="ghost"
                    onClick={() => setDrawerOpen(false)}
                  >
                    <X aria-hidden="true" />
                  </IconButton>
                </div>
                {roster()}
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </Show>
      </Show>
      <main class="panabot-workspace-content">
        <Show when={groupsOpen()}>
          <GroupConversation
            client={props.client}
            close={() => setGroupsOpen(false)}
            openManageGroups={() => openPanel('groups')}
            state={props.state}
          />
        </Show>
        <Show when={!groupsOpen() && studioOpen()}>
          <StudioView
            agent={selected()}
            client={props.client}
            close={() => setStudioOpen(false)}
            state={props.state}
          />
        </Show>
        <Show when={!groupsOpen() && !studioOpen() && page() === 'tasks'}>
          <TasksView openRun={openRun} request={props.client.request} state={props.state} />
        </Show>
        <Show when={!groupsOpen() && !studioOpen() && page() === 'library'}>
          <FilesView request={props.client.request} state={props.state} />
        </Show>
        <Show when={!groupsOpen() && !studioOpen() && page() === 'crm'}>
          <CrmView request={props.client.request} state={props.state} />
        </Show>
        <Show when={!groupsOpen() && !studioOpen() && page() === 'schedule'}>
          <ScheduleView
            client={props.client}
            error={failed}
            openAgent={selectAgent}
            state={props.state}
          />
        </Show>
        <Show when={!groupsOpen() && !studioOpen() && page() === 'workflows'}>
          <WorkflowView client={props.client} openRun={openRun} state={props.state} />
        </Show>
        <Show when={!groupsOpen() && !studioOpen() && page() === 'usage'}>
          <Loading
            fallback={
              <p class="panabot-start" role="status">
                {copy().loadingUsage}
              </p>
            }
          >
            <UsageView client={props.client} state={props.state} />
          </Loading>
        </Show>
        <Show when={!groupsOpen() && !studioOpen() && page() === 'agents'}>
          <Show
            when={selected()}
            fallback={
              <section class="conversation-panel panabot-no-agent">
                <div class="panabot-welcome">
                  <Bot aria-hidden="true" class="panabot-welcome-icon" />
                  <h1>{archived() ? copy().noArchived : copy().firstAgent}</h1>
                  <Button
                    onClick={() => {
                      if (archived()) setArchived(false);
                      else showDialog('new-agent');
                    }}
                  >
                    {archived() ? copy().activeAgents : copy().newAgent}
                  </Button>
                </div>
              </section>
            }
          >
            {(bot) => (
              <Conversation
                agent={bot()}
                agents={subscribers()}
                avatarMood={agentMoods()[bot().id]}
                client={props.client}
                draft={drafts()[draftKey()] ?? emptyDraft}
                draftKey={draftKey()}
                edit={() => showDialog('edit-agent')}
                error={failed}
                focusRun={focusRun()}
                newThread={newThread}
                restore={() => setArchive(bot(), false)}
                selectThread={(threadId) => selectThread(bot().id, threadId)}
                state={props.state}
                switchingWallet={switchingWallet()}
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
            <For each={['browser', 'device', 'groups', 'skills', 'routines', 'tools'] as const}>
              {(panel) => (
                <Button variant="ghost" onClick={() => openPanel(panel)}>
                  {copy()[panel]}
                </Button>
              )}
            </For>
            <Button
              variant="ghost"
              onClick={() => {
                setDialog(undefined);
                setStudioOpen(true);
              }}
            >
              {props.state.locale.startsWith('fa')
                ? 'مرکز کنترل (داشبورد، MCP، ایمیل، API، ریموت)'
                : props.state.locale.startsWith('fr')
                  ? 'Centre de contrôle (Tableaux, MCP, E-mail, API, Distant)'
                  : 'Control Center (Dashboards, MCP, Email, API, Remote)'}
            </Button>
            <Button variant="ghost" onClick={openConnections}>
              {copy().connections}
            </Button>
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
              <Button
                variant="ghost"
                onClick={() => {
                  setDialog(undefined);
                  request({ type: 'openWallet' });
                }}
              >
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
              fallback={
                <p class="panabot-search-empty" role="status">
                  {copy().noMatchingAgent}
                </p>
              }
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
          initialProfile={dialog() === 'edit-agent' ? selected() : undefined}
          initialSelection={defaultModel()}
          instructionsLabel={copy().instructions}
          locale={props.state.locale}
          modelLabel={copy().model}
          models={dialog() === 'new-thread' ? undefined : props.state.models}
          modelsLoading={props.state.modelsLoading}
          nameLabel={dialog() === 'new-thread' ? copy().threadName : copy().agentName}
          saveLabel={copy().save}
          footer={
            <Show when={dialog() === 'edit-agent' && selected()}>
              {(bot) => (
                <Button
                  disabled={busy()}
                  variant="ghost"
                  onClick={() => setArchive(bot(), !bot().archived)}
                >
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
          onSave={(submission) => void save(submission)}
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
      setPortraitTheme(dark ? 'dark' : 'light');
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
          overrideText={(key, params) =>
            sectionUpstreamText(state().locale, key, params) ??
            workspaceText(state().locale, key, params)
          }
        >
          <Workspace client={client} state={state()} />
        </TextProvider>
      )}
    </Show>
  );
}

render(() => <App />, document.getElementById('root')!);
