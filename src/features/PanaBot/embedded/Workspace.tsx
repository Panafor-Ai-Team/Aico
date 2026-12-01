import { Flexbox, Text } from '@lobehub/ui';
import { Button } from '@lobehub/ui/base-ui';
import { useThemeMode } from 'antd-style';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useClientDataSWR } from '@/libs/swr';
import { useElectronStore } from '@/store/electron';
import { ensureElectronIpc } from '@/utils/electron/ipc';

import {
  type EmbeddedWorkspace,
  OPENBOT_ORIGIN,
  type WorkspaceAction,
  type WorkspacePanel,
  type WorkspaceWallet,
} from '../../../../apps/desktop/panabot-openbot/contract';
import { getPanabotBridge, type PanabotScope } from '../bridge';
import BrowserPanel from '../browser/BrowserPanel';
import DevicePanel from '../device/DevicePanel';
import Dictation from '../Dictation';
import IntegrationsPanel from '../integrations/IntegrationsPanel';
import Library from '../Library';
import { runReasonKeys } from '../runReasons';
import { styles } from '../styles';
import { useLiveRun } from '../useLiveRun';
import { useLocalWorkspace } from '../useLocalWorkspace';
import { WorkspaceToolsPanel } from '../workspaceTools/WorkspaceToolsPanel';
import { workspacePort } from './port';
import { useHostDictation } from './useHostDictation';

interface Props {
  scope: PanabotScope;
  wallets: WorkspaceWallet[];
  workspace: string;
}

interface ModelCatalog {
  failed?: boolean;
  items: EmbeddedWorkspace['models'];
  payer?: string;
}

const emptyModels: EmbeddedWorkspace['models'] = [];

function Frame({
  state,
  progress,
  perform,
}: {
  state: EmbeddedWorkspace;
  progress: { id: string; text: string } | null;
  perform: (action: WorkspaceAction) => Promise<unknown>;
}) {
  const { t } = useTranslation('panabot');
  const [generation, setGeneration] = useState(0);
  const [failed, setFailed] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const port = useRef<ReturnType<typeof workspacePort> | null>(null);
  const latest = useRef({ state, progress, perform });
  useLayoutEffect(() => {
    latest.current = { state, progress, perform };
  });
  useLayoutEffect(() => {
    // React Activity preserves the document but closes its port between tabs.
    // Keep the existing view and draft visible until input can reach the host.
    const iframe = frame.current;
    if (iframe) iframe.inert = true;
    const timer = window.setTimeout(() => setFailed(true), 12_000);
    const connection = workspacePort({
      frame: () => frame.current?.contentWindow ?? null,
      run: (action) => latest.current.perform(action),
      connected: () => {
        window.clearTimeout(timer);
        if (iframe) iframe.inert = false;
        setFailed(false);
        connection.send({ type: 'state', state: latest.current.state });
        connection.send({ type: 'progress', progress: latest.current.progress });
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
  return (
    <>
      {failed && (
        <div className={styles.row} role="alert">
          <Text type="danger">{t('error.load')}</Text>
          <Button
            size="small"
            onClick={() => {
              setFailed(false);
              setGeneration((value) => value + 1);
            }}
          >
            {t('retry')}
          </Button>
        </div>
      )}
      <iframe
        className={styles.embeddedFrame}
        key={generation}
        ref={frame}
        // eslint-disable-next-line @eslint-react/dom/no-unsafe-iframe-sandbox -- A separate app://panabot origin authenticates the guest. The parent is app://renderer.
        sandbox="allow-scripts allow-same-origin allow-forms"
        src={OPENBOT_ORIGIN + '/'}
        title="PanaBot"
      />
    </>
  );
}

export default function Workspace({ scope, wallets, workspace }: Props) {
  const { t, i18n } = useTranslation('panabot');
  const { isDarkMode } = useThemeMode();
  const [panel, setPanel] = useState<WorkspacePanel | null>(null);
  const [catalog, setCatalog] = useState<ModelCatalog>();
  const [selectedWallet, setSelectedWallet] = useState<WorkspaceWallet>();
  const availableWallet = wallets.find(
    (item) => item.organizationId === (selectedWallet?.organizationId ?? scope.organizationId),
  );
  const wallet = useMemo(
    () =>
      availableWallet ??
      selectedWallet ?? { label: workspace, organizationId: scope.organizationId },
    [availableWallet, scope.organizationId, selectedWallet, workspace],
  );
  const alternatePayer =
    wallet.organizationId === scope.organizationId
      ? undefined
      : (wallet.organizationId ?? undefined);
  const currentCatalog = catalog && catalog.payer === alternatePayer ? catalog : undefined;
  const walletAvailable = availableWallet !== undefined;
  const models = walletAvailable ? (currentCatalog?.items ?? emptyModels) : emptyModels;
  const modelsFailed = !walletAvailable || currentCatalog?.failed;
  const modelsLoading = walletAvailable && !currentCatalog;
  const [address, setAddress] = useState('');
  const [attempt, setAttempt] = useState(0);
  const { busy, error, refresh, send, snapshot } = useLocalWorkspace(scope);
  const {
    data: balances,
    isLoading: walletBalancesLoading,
    mutate: updateBalances,
  } = useClientDataSWR(
    snapshot ? ['panabot-wallet-balances', scope.ownerKey, scope.organizationId] : null,
    () => getPanabotBridge().walletBalances({ scope, syncLive: false }),
    { dedupingInterval: 5000, shouldRetryOnError: false },
  );
  const refreshingBalances = useRef<Promise<unknown> | undefined>(undefined);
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
    if (!walletAvailable) return;
    let live = true;
    void getPanabotBridge()
      .models({ scope, walletOrganizationId: alternatePayer })
      .then(
        (items) => {
          if (live) setCatalog({ items, payer: alternatePayer });
        },
        () => {
          if (live) setCatalog({ failed: true, items: emptyModels, payer: alternatePayer });
        },
      );
    return () => {
      live = false;
    };
  }, [alternatePayer, attempt, scope, walletAvailable]);
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const visibleWallets = useMemo(() => {
    const byOrganization = new Map(balances?.map((balance) => [balance.organizationId, balance]));
    const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
    return wallets.map((entry) => {
      const balance = byOrganization.get(entry.organizationId);
      const amount = Number(balance?.remainingPi);
      return balance && Number.isFinite(amount)
        ? { ...entry, balance: { amount: format.format(amount) + ' π', stale: balance.stale } }
        : entry;
    });
  }, [balances, locale, wallets]);
  const visibleWallet =
    visibleWallets.find((entry) => entry.organizationId === wallet.organizationId) ?? wallet;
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
        auxiliaryOpen: showingPanel,
        canOpenWallet: scope.organizationId === null,
        dark: isDarkMode,
        locale,
        models,
        modelsLoading,
        organizationReasonLabels,
        reasonLabels,
        snapshot,
        wallet: visibleWallet,
        walletBalancesLoading,
        wallets: visibleWallets,
        workspace,
      },
    [
      isDarkMode,
      locale,
      models,
      modelsLoading,
      organizationReasonLabels,
      reasonLabels,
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
    switch (action.type) {
      case 'command': {
        // Preserve the child's journal key when a saved request is retried.
        const next = await bridge.send({ command: action.command, scope });
        void refresh();
        return next;
      }
      case 'attach': {
        const attachment = await bridge.attachFile({ scope });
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
        setPanel(action.panel);
        return null;
      }
      case 'refreshWalletBalances': {
        if (!refreshingBalances.current) {
          refreshingBalances.current = updateBalances(
            bridge.walletBalances({ scope, syncLive: true }),
            { revalidate: false },
          )
            .catch(() => undefined)
            .finally(() => {
              refreshingBalances.current = undefined;
            });
        }
        await refreshingBalances.current;
        return null;
      }
      case 'selectWallet': {
        const next = wallets.find((item) => item.organizationId === action.organizationId);
        if (!next) throw new Error('PANABOT_SCOPE_DENIED');
        if (next.organizationId === wallet.organizationId) return null;
        setCatalog(undefined);
        setSelectedWallet(next);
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
  return (
    <Flexbox className={styles.embeddedLayout} gap={8}>
      {(error || modelsFailed) && (
        <div className={styles.row} role="alert">
          <Text type="danger">{t(error ?? 'error.load')}</Text>
          <Button
            size="small"
            onClick={() => {
              void refresh();
              setCatalog(undefined);
              setAttempt((n) => n + 1);
            }}
          >
            {t('refresh')}
          </Button>
        </div>
      )}
      {!snapshot && !error && <Text role="status">{t('loading')}</Text>}
      {snapshot && state && (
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
                <DevicePanel refresh={refresh} scope={scope} snapshot={snapshot} />
              )}
              {panel === 'integrations' && <IntegrationsPanel scope={scope} />}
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
      )}
    </Flexbox>
  );
}
