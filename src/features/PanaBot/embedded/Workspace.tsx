import { Button, Flexbox, Text, useThemeMode } from '@lobehub/ui';
import { ArrowLeft } from 'lucide-react';
import { use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSWRConfig } from 'swr';

import { useWorkspaces } from '@/business/client/hooks/useWorkspaces';
import NeuralNetworkLoading from '@/components/NeuralNetworkLoading';
import { formatPiAmount } from '@/features/AicoBilling/piToken';
import { useUserMemoryAllowed } from '@/helpers/userMemoryAvailability';
import { ORG_MODEL_ACCESS_REFRESH_INTERVAL } from '@/hooks/useEnabledChatModels';
import { userMemoryKeys } from '@/libs/swr/keys';
import { useElectronStore } from '@/store/electron';
import { useUserStore } from '@/store/user';
import { settingsSelectors } from '@/store/user/selectors';
import { ensureElectronIpc } from '@/utils/electron/ipc';

import {
  type EmbeddedWorkspace,
  OPENBOT_ORIGIN,
  type WorkspaceAction,
  type WorkspacePanel,
  type WorkspaceResume,
  type WorkspaceWallet,
} from '../../../../apps/desktop/panabot-openbot/contract';
import { getPanabotBridge, type PanabotScope } from '../bridge';
import BrowserPanel from '../browser/BrowserPanel';
import { PanabotNavigationContext } from '../desktopNavigation';
import DevicePanel from '../device/DevicePanel';
import { useComputerControl } from '../device/useComputerControl';
import Dictation from '../Dictation';
import Library from '../Library';
import { runReasonKeys } from '../runReasons';
import { styles } from '../styles';
import { useLiveRun } from '../useLiveRun';
import { useLocalWorkspace } from '../useLocalWorkspace';
import { WorkspaceToolsPanel } from '../workspaceTools/WorkspaceToolsPanel';
import { workspacePort } from './port';
import { useHostDictation } from './useHostDictation';
import { useWalletBalances } from './useWalletBalances';

interface Props {
  focusWallet: boolean;
  onRemember: (resume: WorkspaceResume) => void;
  onSelectWallet: (organizationId: string | null, resume: WorkspaceResume) => void;
  organizationSlug?: string;
  resume?: WorkspaceResume;
  scope: PanabotScope;
  wallets: WorkspaceWallet[];
  workspace: string;
}

interface ModelCatalog {
  failed?: boolean;
  items: EmbeddedWorkspace['models'];
}

const emptyModels: EmbeddedWorkspace['models'] = [];
const accountMemoryKeys = [
  userMemoryKeys.activities.root,
  userMemoryKeys.contexts.root,
  userMemoryKeys.experiences.root,
  userMemoryKeys.preferences.root,
  userMemoryKeys.retrieve.root,
  userMemoryKeys.tags.root,
];

function WorkspaceHeader() {
  const { t } = useTranslation('panabot');
  const { backToPanaChat } = use(PanabotNavigationContext);
  return (
    <header className={styles.toolbar}>
      <Button icon={ArrowLeft} size="small" type="text" onClick={backToPanaChat}>
        {t('navigation.backToPanaChat')}
      </Button>
      <h1 className={styles.toolbarTitle}>{t('title')}</h1>
    </header>
  );
}

function WorkspaceStatus({ workspace, onRetry }: { workspace: string; onRetry?: () => void }) {
  const { t } = useTranslation('panabot');
  return (
    <div
      className={styles.workspaceStatus}
      data-panabot-workspace-status={onRetry ? 'error' : 'loading'}
    >
      <WorkspaceHeader />
      {onRetry ? (
        <div className={styles.workspaceStatusBody} role="alert">
          <Text type="danger">{t('error.load')}</Text>
          <Button size="small" onClick={onRetry}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <div className={styles.workspaceStatusBody} role="status">
          <div aria-hidden>
            <NeuralNetworkLoading size={40} />
          </div>
          <Text type="secondary">{t('scope.opening', { workspace })}</Text>
        </div>
      )}
    </div>
  );
}

function Frame({
  state,
  progress,
  perform,
}: {
  state: EmbeddedWorkspace;
  progress: { activeTool?: string; id: string; text: string } | null;
  perform: (action: WorkspaceAction) => Promise<unknown>;
}) {
  const [generation, setGeneration] = useState(0);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading');
  const frame = useRef<HTMLIFrameElement>(null);
  const port = useRef<ReturnType<typeof workspacePort> | null>(null);
  const latest = useRef({ state, progress, perform });
  useLayoutEffect(() => {
    latest.current = { state, progress, perform };
  });
  useLayoutEffect(() => {
    // Activity disconnects the port for inactive tabs without discarding painted content.
    const iframe = frame.current;
    if (iframe) iframe.inert = true;
    const timer = window.setTimeout(() => setPhase('failed'), 12_000);
    const connection = workspacePort({
      frame: () => frame.current?.contentWindow ?? null,
      run: (action) => latest.current.perform(action),
      connected: () => {
        connection.send({ type: 'state', state: latest.current.state });
        connection.send({ type: 'progress', progress: latest.current.progress });
      },
      rendered: () => {
        window.clearTimeout(timer);
        if (iframe) iframe.inert = false;
        setPhase('ready');
        connection.send({ type: 'activate' });
      },
    });
    port.current = connection;
    return () => {
      window.clearTimeout(timer);
      if (iframe) iframe.inert = true;
      connection.close();
      port.current = null;
    };
  }, [generation]);
  useEffect(() => {
    port.current?.send({ type: 'state', state });
  }, [state]);
  useEffect(() => {
    port.current?.send({ type: 'progress', progress });
  }, [progress]);
  const retry = () => {
    setPhase('loading');
    setGeneration((value) => value + 1);
  };
  return (
    <>
      <iframe
        className={styles.embeddedFrame}
        data-panabot-loading={phase === 'ready' ? undefined : ''}
        inert={phase !== 'ready'}
        key={generation}
        ref={frame}
        // eslint-disable-next-line @eslint-react/dom/no-unsafe-iframe-sandbox -- A separate app://panabot origin authenticates the guest. The parent is app://renderer.
        sandbox="allow-scripts allow-same-origin allow-forms"
        src={OPENBOT_ORIGIN + '/'}
        title="PanaBot"
      />
      {phase !== 'ready' && (
        <WorkspaceStatus
          workspace={state.workspace}
          onRetry={phase === 'failed' ? retry : undefined}
        />
      )}
    </>
  );
}

export default function Workspace({
  focusWallet,
  onRemember,
  onSelectWallet,
  organizationSlug,
  resume,
  scope,
  wallets,
  workspace,
}: Props) {
  const { t, i18n } = useTranslation('panabot');
  const { active, backToPanaChat } = use(PanabotNavigationContext);
  const workspaces = useWorkspaces();
  const { isDarkMode } = useThemeMode();
  const [panel, setPanel] = useState<WorkspacePanel | null>(null);
  const [catalog, setCatalog] = useState<ModelCatalog>();
  const models = catalog?.items ?? emptyModels;
  const modelsLoading = !catalog;
  const computer = useComputerControl(scope);
  const [deviceBotId, setDeviceBotId] = useState<string>();
  const [address, setAddress] = useState('');
  const [attempt, setAttempt] = useState(0);
  const { busy, error, refresh, send, snapshot } = useLocalWorkspace(scope);
  const { mutate } = useSWRConfig();
  const userMemoryAllowed = useUserMemoryAllowed();
  const memoryEnabled = useUserStore(
    (state) =>
      state.isUserStateInit && state.isSignedIn === true && settingsSelectors.memoryEnabled(state),
  );
  const autoExtract = useUserStore(
    (state) => settingsSelectors.currentMemorySettings(state).autoExtract !== false,
  );
  const accountMemoryEnabled = active && userMemoryAllowed && memoryEnabled;
  const latestMemorySave = snapshot?.runs.find(({ memorySaved }) => memorySaved)?.id;
  const refreshAccountMemory = useCallback(() => {
    void mutate((key) => Array.isArray(key) && accountMemoryKeys.includes(key[0])).catch(() => {});
  }, [mutate]);
  useEffect(() => {
    if (latestMemorySave) refreshAccountMemory();
  }, [latestMemorySave, refreshAccountMemory]);
  const workspaceReady = !!snapshot;
  useLayoutEffect(() => {
    if (!workspaceReady || !accountMemoryEnabled) return;
    const bridge = getPanabotBridge();
    const configure = (enabled: boolean) => {
      void bridge
        .configureAccountMemory({
          autoExtract: enabled && autoExtract,
          enabled,
          ownerKey: scope.ownerKey,
        })
        .catch(() => {});
    };
    configure(true);
    return () => configure(false);
  }, [accountMemoryEnabled, autoExtract, scope.ownerKey, workspaceReady]);
  const {
    balances,
    isLoading: walletBalancesLoading,
    pending,
    refresh: refreshWallets,
  } = useWalletBalances(scope, snapshot);
  const dictation = useHostDictation(!!snapshot);
  const frameSlot = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const wasInPanel = useRef(false);
  const showingPanel = Boolean(panel || dictation.open);
  useLayoutEffect(() => {
    if (showingPanel) backButton.current?.focus();
    else if (wasInPanel.current) frameSlot.current?.querySelector('iframe')?.focus();
    wasInPanel.current = showingPanel;
  }, [showingPanel]);

  const progress = useLiveRun(
    scope,
    !!snapshot?.runs.some((run) => run.status === 'running' || run.status === 'queued'),
  );
  useEffect(() => {
    let live = true;
    const loadModels = (isBackground = false) => {
      void getPanabotBridge()
        .models({ scope })
        .then(
          (items) => {
            if (live) setCatalog({ items });
          },
          () => {
            if (live && !isBackground) setCatalog({ failed: true, items: emptyModels });
          },
        );
    };
    loadModels(false);
    const interval = window.setInterval(() => loadModels(true), ORG_MODEL_ACCESS_REFRESH_INTERVAL);
    const onFocus = () => loadModels(true);
    window.addEventListener('focus', onFocus);
    return () => {
      live = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [attempt, scope]);
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const visibleWallets = useMemo(() => {
    const byOrganization = new Map(balances?.map((balance) => [balance.organizationId, balance]));
    return wallets.map((entry) => {
      const balance = byOrganization.get(entry.organizationId);
      const change = pending.get(entry.organizationId);
      const amount = Math.min(
        balance ? Number(balance.remainingPi) : Infinity,
        change?.estimatedRemainingPi ?? Infinity,
      );
      return Number.isFinite(amount)
        ? {
            ...entry,
            balance: {
              amount: formatPiAmount(amount),
              stale: balance?.stale ?? false,
              updating: !!change,
            },
          }
        : entry;
    });
  }, [balances, pending, wallets]);
  const visibleWallet = useMemo(
    () =>
      visibleWallets.find((entry) => entry.organizationId === scope.organizationId) ?? {
        label: workspace,
        organizationId: scope.organizationId,
      },
    [scope.organizationId, visibleWallets, workspace],
  );
  const reasonLabels = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(runReasonKeys(scope.organizationId !== null)).map(([code, key]) => [
          code,
          t(key),
        ]),
      ),
    [scope.organizationId, t],
  );
  const organizationReasonLabels = useMemo(
    () =>
      Object.fromEntries(Object.entries(runReasonKeys(true)).map(([code, key]) => [code, t(key)])),
    [t],
  );
  const state = useMemo<EmbeddedWorkspace | undefined>(
    () =>
      snapshot && {
        accountMemoryEnabled,
        auxiliaryOpen: showingPanel,
        canOpenWallet: scope.organizationId === null,
        computerControlSupported: computer.supported,
        dark: isDarkMode,
        focusWallet,
        locale,
        models,
        modelsLoading,
        organizationReasonLabels,
        reasonLabels,
        resume,
        snapshot,
        wallet: visibleWallet,
        walletBalancesLoading,
        wallets: visibleWallets,
        workspace,
      },
    [
      accountMemoryEnabled,
      computer.supported,
      focusWallet,
      isDarkMode,
      locale,
      models,
      modelsLoading,
      organizationReasonLabels,
      reasonLabels,
      resume,
      showingPanel,
      scope.organizationId,
      snapshot,
      visibleWallet,
      visibleWallets,
      walletBalancesLoading,
      workspace,
    ],
  );

  const perform = async (action: WorkspaceAction) => {
    const bridge = getPanabotBridge();
    const configureMemory = (enabled = accountMemoryEnabled) =>
      bridge.configureAccountMemory({
        autoExtract: enabled && autoExtract,
        enabled,
        ownerKey: scope.ownerKey,
      });
    switch (action.type) {
      case 'backToPanaChat': {
        await bridge.stopComputer({ scope, sessionOnly: true });
        // Finish disabling account memory before the next tab can start a run.
        if (accountMemoryEnabled) await configureMemory(false);
        backToPanaChat();
        return null;
      }
      case 'openConnections': {
        await bridge.stopComputer({ scope, sessionOnly: true });
        const target = scope.organizationId
          ? workspaces.find(
              ({ id, slug }) =>
                id === scope.organizationId || (organizationSlug && slug === organizationSlug),
            )
          : undefined;
        onRemember(action.resume);
        if (scope.organizationId && workspaces.length > 0 && !target)
          throw new Error('PANABOT_SCOPE_DENIED');
        useElectronStore
          .getState()
          .addTab(target ? `/${target.slug}/settings/connector` : '/settings/connector');
        return null;
      }
      case 'command': {
        if (['answerRun', 'retryRun', 'startRun', 'startWorkflow'].includes(action.command.type))
          await configureMemory();
        // Preserve the child's journal key when a saved request is retried.
        try {
          const next = await bridge.send({ command: action.command, scope });
          void refresh();
          return next;
        } catch (error) {
          if (error instanceof Error && error.message.includes('PANABOT_REVISION_CONFLICT'))
            await refresh();
          throw error;
        }
      }
      case 'remember': {
        if (!accountMemoryEnabled) throw new Error('PANABOT_MEMORY_DISABLED');
        await configureMemory();
        const saved = await bridge.remember({ scope, text: action.text });
        if (saved) refreshAccountMemory();
        return saved;
      }
      case 'setRoutineComputer': {
        const changed = await bridge.setRoutineComputer({
          enabled: action.enabled,
          revision: action.revision,
          routineId: action.routineId,
          scope,
        });
        if (changed) await refresh();
        return changed;
      }
      case 'attach': {
        const attachment = await bridge.attachFile({ dropped: action.dropped, scope });
        if (attachment) await refresh();
        return attachment;
      }
      case 'dictate': {
        if (panel) throw new Error('PANABOT_VOICE_BUSY');
        return dictation.start();
      }
      case 'history': {
        return bridge.history({
          before: action.before,
          botId: action.botId,
          scope,
          threadId: action.threadId,
        });
      }
      case 'usage': {
        return bridge.usage({ range: action.range, scope });
      }
      case 'previewFile': {
        return bridge.previewFile({ id: action.id, kind: action.kind, scope });
      }
      case 'saveFileCopy': {
        const device = ensureElectronIpc().panabotDevice;
        const input = { id: action.id, scope };
        return !!(action.kind === 'report'
          ? await device.exportReport(input)
          : await device.exportAttachment(input));
      }
      case 'openArtifact': {
        await bridge.openArtifact({ id: action.id, scope });
        return null;
      }
      case 'openPanel': {
        setAddress('');
        setDeviceBotId(action.botId);
        setPanel(action.panel);
        return null;
      }
      case 'parityState': {
        if (!bridge.parityState) return null;
        return bridge.parityState({
          botId: action.botId,
          freshMemories: action.freshMemories,
          includeMemories: action.includeMemories,
          scope,
        });
      }
      case 'parityAction': {
        if (!bridge.parityAction) return null;
        if (action.action.type === 'saveMemory' || action.action.type === 'deleteMemory') {
          await configureMemory();
        }
        const result = await bridge.parityAction({
          action: action.action,
          botId: action.botId,
          scope,
        });
        if (
          ['importAgentBundle', 'importSkillDir', 'killAll', 'setPermission'].includes(
            action.action.type,
          )
        ) {
          void refresh();
        }
        if (action.action.type === 'saveMemory' || action.action.type === 'deleteMemory') {
          refreshAccountMemory();
        }
        return result;
      }
      case 'refreshWalletBalances': {
        await refreshWallets();
        return null;
      }
      case 'selectWallet': {
        if (action.organizationId !== scope.organizationId) {
          await bridge.stopComputer({ scope, sessionOnly: true });
          onSelectWallet(action.organizationId, action.resume);
        }
        return null;
      }
      case 'openMemory': {
        await bridge.stopComputer({ scope, sessionOnly: true });
        const target = scope.organizationId
          ? workspaces.find(
              ({ id, slug }) =>
                id === scope.organizationId || (organizationSlug && slug === organizationSlug),
            )
          : undefined;
        useElectronStore.getState().addTab(target ? `/${target.slug}/memory` : '/memory');
        return null;
      }
      case 'openWallet': {
        if (scope.organizationId !== null) throw new Error('PANABOT_SCOPE_DENIED');
        useElectronStore.getState().addTab('/me/settings/credits', { title: t('billing.wallet') });
        return null;
      }
      case 'openExternal': {
        const url = new URL(action.url);
        if (url.protocol !== 'https:' || url.username || url.password)
          throw new Error('PANABOT_BROWSER_URL');
        // Present the URL to the person. The native browser's normal Open operation
        // applies its full address policy and owns any request to the selected site.
        setAddress(url.href);
        setPanel('browser');
        return null;
      }
    }
  };

  const { botId: computerBotId, change: changeComputer } = computer;
  useEffect(() => {
    if (!computerBotId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !event.repeat &&
        (event.key === 'Escape' || event.code === 'Escape') &&
        event.shiftKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey
      ) {
        event.preventDefault();
        void changeComputer();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [changeComputer, computerBotId]);

  const retryWorkspace = () => {
    void refresh();
    setCatalog(undefined);
    setAttempt((value) => value + 1);
  };
  if (!snapshot || !state)
    return <WorkspaceStatus workspace={workspace} onRetry={error ? retryWorkspace : undefined} />;

  const activeComputerBotName = computer.botId
    ? snapshot.bots.find((bot) => bot.id === computer.botId)?.name
    : undefined;

  return (
    <Flexbox className={styles.embeddedLayout}>
      {showingPanel && <WorkspaceHeader />}
      {computer.botId && (
        <div
          aria-label={t('computer.active', { name: activeComputerBotName })}
          className={styles.computerBanner}
          role="status"
        >
          <div className={styles.computerBannerInfo}>
            <span aria-hidden className={styles.computerLiveDot} />
            <span className={styles.computerLabel}>{t('computer.activeLabel')}</span>
            {activeComputerBotName && (
              <>
                <span aria-hidden className={styles.computerSeparator}>
                  ·
                </span>
                <span className={styles.computerAgentName} dir="auto">
                  {activeComputerBotName}
                </span>
              </>
            )}
            <kbd className={styles.computerShortcut} dir="ltr">
              Shift+Esc
            </kbd>
          </div>
          <Button danger size="small" onClick={() => void computer.change()}>
            {t('computer.stop')}
          </Button>
        </div>
      )}
      {(error || catalog?.failed) && (
        <div className={styles.alertBanner} role="alert">
          <Text type="danger">{t(error ?? 'error.load')}</Text>
          <Button size="small" onClick={retryWorkspace}>
            {t('refresh')}
          </Button>
        </div>
      )}
      <div className={styles.workspaceStack}>
        <div
          aria-hidden={showingPanel || undefined}
          className={styles.frameSlot}
          inert={showingPanel}
          ref={frameSlot}
        >
          <Frame perform={perform} progress={progress} state={state} />
        </div>
        {dictation.open && (
          <section aria-label={t('dictation.start')} className={styles.auxiliaryPanel}>
            <Button ref={backButton} size="small" onClick={() => dictation.finish(null)}>
              {t('library.close')}
            </Button>
            <Dictation disabled={busy} locale={locale} scope={scope} onText={dictation.finish} />
          </section>
        )}
        {panel && (
          <section aria-label={t(`tabs.${panel}`)} className={styles.auxiliaryPanel}>
            <Button ref={backButton} size="small" onClick={() => setPanel(null)}>
              {t('library.close')}
            </Button>
            {panel === 'browser' && (
              <BrowserPanel
                busy={busy}
                initialAddress={address}
                key={address}
                scope={scope}
                send={send}
                snapshot={snapshot}
              />
            )}
            {panel === 'device' && (
              <>
                {computer.supported && deviceBotId && !computer.botId && (
                  <div className={styles.row}>
                    <Button
                      disabled={computer.busy}
                      onClick={() => void computer.change(deviceBotId)}
                    >
                      {t('computer.start')}
                    </Button>
                    {computer.failed && (
                      <Text role="alert" type="danger">
                        {t('computer.failed')}
                      </Text>
                    )}
                  </div>
                )}
                <DevicePanel refresh={refresh} scope={scope} snapshot={snapshot} />
              </>
            )}
            {panel === 'tools' && (
              <WorkspaceToolsPanel scope={scope} send={send} snapshot={snapshot} />
            )}
            {(panel === 'groups' || panel === 'skills' || panel === 'routines') && (
              <Library
                busy={busy}
                key={panel}
                kind={panel}
                scope={scope}
                send={send}
                snapshot={snapshot}
              />
            )}
          </section>
        )}
      </div>
    </Flexbox>
  );
}
