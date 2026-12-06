import { Button, Input } from '@openbot/ui';
import { createEffect, createSignal, For, Show } from 'solid-js';

import type {
  PanabotBot,
  PanabotParityAction,
  PanabotParityState,
} from '../src/common/panabot/contracts';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';

type StudioTab = 'crm' | 'dashboards' | 'email_sites' | 'local_api' | 'mcp' | 'system';

interface StudioCopy {
  addAccount: string;
  addCardEmpty: string;
  addRule: string;
  addServer: string;
  approve: string;
  back: string;
  calendarExport: string;
  closeWait: string;
  connect: string;
  connectCode: string;
  crmTab: string;
  dashboardsTab: string;
  delete: string;
  diagnose: string;
  diagnosticsReport: string;
  emailSitesTab: string;
  enabled: string;
  exportAgent: string;
  fullControl: string;
  hostRemote: string;
  importAgent: string;
  importNordPass: string;
  importSkill: string;
  killSwitch: string;
  listTools: string;
  liveVoice: string;
  localApiTab: string;
  mcpTab: string;
  none: string;
  openPreview: string;
  permissionsTitle: string;
  publish: string;
  readWorkspace: string;
  refresh: string;
  reject: string;
  remoteTitle: string;
  startApi: string;
  stopApi: string;
  stopPreviews: string;
  stopRemote: string;
  systemTab: string;
  tablesTitle: string;
  title: string;
  visualsTitle: string;
  waitsTitle: string;
}

function studioCopy(locale: string): StudioCopy {
  if (locale.startsWith('fa')) {
    return {
      addAccount: 'افزودن اکانت ایمیل',
      addCardEmpty: 'هنوز کارتی ساخته نشده است. از ایجنت بخواهید داشبورد یا نمودار بسازد.',
      addRule: 'افزودن قانون',
      addServer: 'افزودن سرور MCP',
      approve: 'تأیید',
      back: 'بازگشت به گفتگو',
      calendarExport: 'خروجی تقویم (.ics)',
      closeWait: 'بستن انتظار',
      connect: 'اتصال',
      connectCode: 'کد جفت‌سازی میزبان',
      crmTab: 'CRM پیشرفته',
      dashboardsTab: 'داشبورد و ویژوال',
      delete: 'حذف',
      diagnose: 'تست سلامت کنترل دسکتاپ',
      diagnosticsReport: 'گزارش عیب‌یابی (حذف اطلاعات حساس)',
      emailSitesTab: 'ایمیل و سایت‌ها',
      enabled: 'فعال',
      exportAgent: 'خروجی بسته ایجنت (.zip)',
      fullControl: 'کنترل کامل',
      hostRemote: 'میزبانی این سیستم (LAN)',
      importAgent: 'ورود بسته ایجنت (.zip)',
      importNordPass: 'ورود CSV از NordPass',
      importSkill: 'ورود پوشه مهارت (SKILL.md)',
      killSwitch: 'توقف فوری همه دسترسی‌ها (Ctrl+Alt+Shift+F12)',
      listTools: 'ابزارها',
      liveVoice: 'حالت صوتی زنده',
      localApiTab: 'API محلی و رویدادها',
      mcpTab: 'MCP محلی و مهارت‌ها',
      none: 'غیرفعال',
      openPreview: 'پیش‌نمایش محلی',
      permissionsTitle: 'سطح دسترسی سشن به سیستم و شل',
      publish: 'انتشار',
      readWorkspace: 'خواندن + پوشه کاری',
      refresh: 'بروزرسانی',
      reject: 'رد',
      remoteTitle: 'کنترل دسکتاپ ریموت روی شبکه محلی (TLS-PSK)',
      startApi: 'شروع API محلی',
      stopApi: 'توقف API محلی',
      stopPreviews: 'توقف همه پیش‌نمایش‌ها',
      stopRemote: 'توقف میزبانی',
      systemTab: 'دسترسی و سیستم',
      tablesTitle: 'جدول‌های داده',
      title: 'مرکز کنترل و ابزارهای پیشرفته PanaBot',
      visualsTitle: 'ویژوال‌های HTML اخیر',
      waitsTitle: 'رویدادهای در حال انتظار (Webhook)',
    };
  }
  if (locale.startsWith('fr')) {
    return {
      addAccount: 'Ajouter un compte e-mail',
      addCardEmpty: 'Aucune carte pour le moment. Demandez à un agent de créer un tableau de bord.',
      addRule: 'Ajouter une règle',
      addServer: 'Ajouter un serveur MCP',
      approve: 'Approuver',
      back: 'Retour au chat',
      calendarExport: 'Exporter le calendrier (.ics)',
      closeWait: 'Fermer',
      connect: 'Connecter',
      connectCode: 'Code de jumelage',
      crmTab: 'CRM avancé',
      dashboardsTab: 'Tableaux & Visuels',
      delete: 'Supprimer',
      diagnose: 'Diagnostiquer le contrôle bureau',
      diagnosticsReport: 'Rapport de diagnostic anonymisé',
      emailSitesTab: 'E-mail & Sites',
      enabled: 'Actif',
      exportAgent: 'Exporter l’agent (.zip)',
      fullControl: 'Contrôle total',
      hostRemote: 'Héberger ce PC (LAN)',
      importAgent: 'Importer un agent (.zip)',
      importNordPass: 'Importer CSV NordPass',
      importSkill: 'Importer dossier SKILL.md',
      killSwitch: 'Arrêt d’urgence (Ctrl+Alt+Shift+F12)',
      listTools: 'Outils',
      liveVoice: 'Voix en direct',
      localApiTab: 'API locale & Événements',
      mcpTab: 'MCP local & Compétences',
      none: 'Désactivé',
      openPreview: 'Aperçu local',
      permissionsTitle: 'Permissions système & shell de la session',
      publish: 'Publier',
      readWorkspace: 'Lecture + espace',
      refresh: 'Actualiser',
      reject: 'Refuser',
      remoteTitle: 'Contrôle bureau à distance LAN (TLS-PSK)',
      startApi: 'Démarrer API locale',
      stopApi: 'Arrêter API locale',
      stopPreviews: 'Arrêter les aperçus',
      stopRemote: 'Arrêter l’hôte',
      systemTab: 'Système & Accès',
      tablesTitle: 'Tables de données',
      title: 'Centre de contrôle PanaBot',
      visualsTitle: 'Visuels HTML récents',
      waitsTitle: 'Événements en attente (Webhooks)',
    };
  }
  return {
    addAccount: 'Add Email Account',
    addCardEmpty: 'No dashboard cards yet. Ask an agent to create a chart, metric, or visual.',
    addRule: 'Add Rule',
    addServer: 'Add MCP Server',
    approve: 'Approve',
    back: 'Back to Chat',
    calendarExport: 'Export Schedule (.ics)',
    closeWait: 'Close Wait',
    connect: 'Connect',
    connectCode: 'Host Pairing Code',
    crmTab: 'Advanced CRM',
    dashboardsTab: 'Dashboards & Visuals',
    delete: 'Delete',
    diagnose: 'Run Desktop Control Diagnostics',
    diagnosticsReport: 'Build Redacted Diagnostics',
    emailSitesTab: 'Email & Sites',
    enabled: 'Enabled',
    exportAgent: 'Export Agent (.zip)',
    fullControl: 'Full Control',
    hostRemote: 'Host This PC (LAN)',
    importAgent: 'Import Agent (.zip)',
    importNordPass: 'Import NordPass CSV',
    importSkill: 'Import Skill Folder (SKILL.md)',
    killSwitch: 'Kill Switch (Ctrl+Alt+Shift+F12)',
    listTools: 'Inspect Tools',
    liveVoice: 'Live Voice',
    localApiTab: 'Local API & Events',
    mcpTab: 'Local MCP & Skills',
    none: 'Off',
    openPreview: 'Preview Local',
    permissionsTitle: 'Session System & Shell Permissions',
    publish: 'Publish',
    readWorkspace: 'Read & Workspace',
    refresh: 'Refresh',
    reject: 'Reject',
    remoteTitle: 'Encrypted LAN Remote Desktop Control (TLS-PSK)',
    startApi: 'Start Local API',
    stopApi: 'Stop Local API',
    stopPreviews: 'Stop All Previews',
    stopRemote: 'Stop Hosting',
    systemTab: 'System & Access',
    tablesTitle: 'Data Tables',
    title: 'PanaBot Control Center',
    visualsTitle: 'Recent HTML Visuals',
    waitsTitle: 'Active Event Waits (Webhooks)',
  };
}

export function StudioView(props: {
  agent?: PanabotBot;
  client: WorkspaceClient;
  close: () => void;
  state: EmbeddedWorkspace;
}) {
  const copy = () => studioCopy(props.state.locale);
  const [tab, setTab] = createSignal<StudioTab>('dashboards');
  const [data, setData] = createSignal<PanabotParityState | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [status, setStatus] = createSignal<string>();
  const [diagText, setDiagText] = createSignal<string>();
  const [remoteCode, setRemoteCode] = createSignal('');
  const [selectedTable, setSelectedTable] = createSignal<{
    name: string;
    rows: Array<{ data: Record<string, unknown>; id: string }>;
  }>();
  const [mcpTools, setMcpTools] = createSignal<
    Record<string, Array<{ description?: string; name: string }>>
  >({});

  // MCP form
  const [mcpName, setMcpName] = createSignal('');
  const [mcpTransport, setMcpTransport] = createSignal<'http' | 'stdio'>('stdio');
  const [mcpCommand, setMcpCommand] = createSignal('');
  const [mcpArgs, setMcpArgs] = createSignal('');
  const [mcpUrl, setMcpUrl] = createSignal('');

  // Email form
  const [emailLabel, setEmailLabel] = createSignal('');
  const [emailAddr, setEmailAddr] = createSignal('');
  const [imapHost, setImapHost] = createSignal('');
  const [smtpHost, setSmtpHost] = createSignal('');
  const [emailUser, setEmailUser] = createSignal('');

  // CRM form
  const [crmTitle, setCrmTitle] = createSignal('');
  const [crmKind, setCrmKind] = createSignal<'metadata' | 'payment_plan' | 'proposal'>('proposal');
  const [crmAmount, setCrmAmount] = createSignal('');
  const [crmCurrency, setCrmCurrency] = createSignal('USD');

  async function refresh() {
    setBusy(true);
    try {
      const next = await props.client.request<PanabotParityState | null>({
        botId: props.agent?.id,
        type: 'parityState',
      });
      setData(next);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Error');
    } finally {
      setBusy(false);
    }
  }

  async function run<T = unknown>(action: PanabotParityAction): Promise<T | undefined> {
    setBusy(true);
    setStatus(undefined);
    try {
      const result = await props.client.request<T>({
        action,
        botId: props.agent?.id,
        type: 'parityAction',
      });
      await refresh();
      return result;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Error');
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  createEffect(
    () => props.agent?.id ?? '',
    () => {
      void refresh();
    },
  );

  const tabs: Array<{ id: StudioTab; label: () => string }> = [
    { id: 'dashboards', label: () => copy().dashboardsTab },
    { id: 'system', label: () => copy().systemTab },
    { id: 'mcp', label: () => copy().mcpTab },
    { id: 'email_sites', label: () => copy().emailSitesTab },
    { id: 'local_api', label: () => copy().localApiTab },
    { id: 'crm', label: () => copy().crmTab },
  ];

  return (
    <section class="panabot-studio">
      <header class="panabot-studio-header">
        <div>
          <h2>{copy().title}</h2>
          <Show when={status()}>
            <p class="panabot-studio-status" role="status">
              {status()}
            </p>
          </Show>
        </div>
        <div class="panabot-studio-actions">
          <Button disabled={busy()} size="sm" variant="ghost" onClick={() => void refresh()}>
            {copy().refresh}
          </Button>
          <Button size="sm" variant="outline" onClick={props.close}>
            {copy().back}
          </Button>
        </div>
      </header>

      <nav class="panabot-studio-tabs" role="tablist">
        <For each={tabs}>
          {(item) => (
            <Button
              aria-selected={tab() === item.id}
              role="tab"
              size="sm"
              variant={tab() === item.id ? 'default' : 'ghost'}
              onClick={() => setTab(item.id)}
            >
              {item.label()}
            </Button>
          )}
        </For>
      </nav>

      <div class="panabot-studio-body">
        <Show when={tab() === 'dashboards'}>
          <div class="panabot-studio-section">
            <h3>{copy().dashboardsTab}</h3>
            <Show
              fallback={<p class="panabot-studio-empty">{copy().addCardEmpty}</p>}
              when={(data()?.dashboardCards.length ?? 0) > 0}
            >
              <div class="panabot-studio-grid">
                <For each={data()?.dashboardCards ?? []}>
                  {(card) => (
                    <article class="panabot-studio-card">
                      <header class="panabot-studio-card-head">
                        <strong dir="auto">{card.title}</strong>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void run({ id: card.id, type: 'deleteDashboardCard' })}
                        >
                          {copy().delete}
                        </Button>
                      </header>
                      <Show
                        when={card.kind === 'html' && typeof card.data.html === 'string'}
                        fallback={
                          <pre class="panabot-studio-pre" dir="ltr">
                            {JSON.stringify(card.data, null, 2)}
                          </pre>
                        }
                      >
                        <iframe
                          class="panabot-visual-iframe"
                          sandbox="allow-scripts"
                          srcdoc={String(card.data.html)}
                          title={card.title}
                        />
                      </Show>
                    </article>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <Show when={(data()?.htmlVisuals.length ?? 0) > 0}>
            <div class="panabot-studio-section">
              <h3>{copy().visualsTitle}</h3>
              <div class="panabot-studio-grid">
                <For each={data()?.htmlVisuals ?? []}>
                  {(visual) => (
                    <article class="panabot-studio-card">
                      <header class="panabot-studio-card-head">
                        <strong dir="auto">{visual.title}</strong>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void run({ id: visual.id, type: 'deleteHtmlVisual' })}
                        >
                          {copy().delete}
                        </Button>
                      </header>
                      <iframe
                        class="panabot-visual-iframe"
                        sandbox="allow-scripts"
                        srcdoc={visual.html}
                        title={visual.title}
                        style={{
                          height: `${Math.min(Math.max(visual.height ?? 320, 180), 640)}px`,
                        }}
                      />
                    </article>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={(data()?.dataTables.length ?? 0) > 0}>
            <div class="panabot-studio-section">
              <h3>{copy().tablesTitle}</h3>
              <div class="panabot-studio-row">
                <For each={data()?.dataTables ?? []}>
                  {(tbl) => (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        const res = await run<{
                          rows: Array<{ data: Record<string, unknown>; id: string }>;
                        }>({ tableName: tbl.tableName, type: 'queryDataTable' });
                        if (res) setSelectedTable({ name: tbl.tableName, rows: res.rows });
                      }}
                    >
                      {tbl.tableName} ({tbl.count})
                    </Button>
                  )}
                </For>
              </div>
              <Show when={selectedTable()}>
                {(tbl) => (
                  <pre class="panabot-studio-pre" dir="ltr">
                    {JSON.stringify(tbl().rows, null, 2)}
                  </pre>
                )}
              </Show>
            </div>
          </Show>
        </Show>

        <Show when={tab() === 'system'}>
          <div class="panabot-studio-section">
            <h3>{copy().permissionsTitle}</h3>
            <div class="panabot-studio-row">
              <For each={['none', 'read_and_workspace', 'full_control'] as const}>
                {(level) => (
                  <Button
                    disabled={busy()}
                    size="sm"
                    variant={data()?.permissionLevel === level ? 'default' : 'outline'}
                    onClick={() =>
                      void run({ botId: props.agent?.id, level, type: 'setPermission' })
                    }
                  >
                    {level === 'none'
                      ? copy().none
                      : level === 'read_and_workspace'
                        ? copy().readWorkspace
                        : copy().fullControl}
                  </Button>
                )}
              </For>
              <Button
                disabled={busy()}
                size="sm"
                variant="outline"
                onClick={() => void run({ type: 'killAll' })}
              >
                {copy().killSwitch}
              </Button>
            </div>
            <div class="panabot-studio-row">
              <Button
                disabled={busy()}
                size="sm"
                variant="outline"
                onClick={async () => {
                  const res = await run<{
                    details: string;
                    displayServer: string;
                    ok: boolean;
                  }>({ type: 'diagnoseComputer' });
                  if (res) {
                    setDiagText(
                      `status: ${res.ok ? 'OK' : 'NEEDS SETUP'}\ndisplayServer: ${res.displayServer}\n${res.details}`,
                    );
                  }
                }}
              >
                {copy().diagnose}
              </Button>
              <Button
                disabled={busy()}
                size="sm"
                variant={data()?.liveVoiceState === 'listening' ? 'default' : 'outline'}
                onClick={() =>
                  void run({
                    state: data()?.liveVoiceState === 'listening' ? 'idle' : 'listening',
                    type: 'setLiveVoice',
                  })
                }
              >
                {copy().liveVoice}: {data()?.liveVoiceState ?? 'idle'}
              </Button>
            </div>
            <Show when={diagText()}>
              <pre class="panabot-studio-pre" dir="ltr">
                {diagText()}
              </pre>
            </Show>
          </div>

          <div class="panabot-studio-section">
            <h3>{copy().remoteTitle}</h3>
            <div class="panabot-studio-row">
              <Show
                when={data()?.remoteHost}
                fallback={
                  <Button
                    disabled={busy()}
                    size="sm"
                    variant="outline"
                    onClick={() => void run({ type: 'hostRemote' })}
                  >
                    {copy().hostRemote}
                  </Button>
                }
              >
                {(host) => (
                  <>
                    <code class="panabot-studio-code" dir="ltr">
                      {host().code}
                    </code>
                    <span dir="ltr">{host().addresses.join(', ')}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void run({ type: 'stopRemote' })}
                    >
                      {copy().stopRemote}
                    </Button>
                  </>
                )}
              </Show>
            </div>
            <form
              class="panabot-studio-row"
              onSubmit={(e) => {
                e.preventDefault();
                const code = remoteCode().trim();
                const botId = props.agent?.id || props.state.snapshot.bots[0]?.id;
                if (!code || !botId) return;
                void run({ botId, code, type: 'connectRemote' }).then(() => setRemoteCode(''));
              }}
            >
              <Input
                dir="ltr"
                placeholder={copy().connectCode}
                value={remoteCode()}
                onValueChange={setRemoteCode}
              />
              <Button disabled={busy() || !remoteCode().trim()} size="sm" type="submit">
                {copy().connect}
              </Button>
            </form>
          </div>
        </Show>

        <Show when={tab() === 'mcp'}>
          <div class="panabot-studio-section">
            <h3>{copy().mcpTab}</h3>
            <form
              class="panabot-studio-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!mcpName().trim()) return;
                void run({
                  ...(mcpTransport() === 'stdio'
                    ? {
                        args: mcpArgs()
                          .split(/\s+/u)
                          .map((s) => s.trim())
                          .filter(Boolean),
                        command: mcpCommand().trim(),
                      }
                    : { url: mcpUrl().trim() }),
                  enabled: true,
                  name: mcpName().trim(),
                  transport: mcpTransport(),
                  type: 'upsertMcpServer',
                }).then(() => {
                  setMcpName('');
                  setMcpCommand('');
                  setMcpArgs('');
                  setMcpUrl('');
                });
              }}
            >
              <div class="panabot-studio-row">
                <Input placeholder="Server name" value={mcpName()} onValueChange={setMcpName} />
                <select
                  class="panabot-studio-select"
                  value={mcpTransport()}
                  onChange={(e) => setMcpTransport(e.currentTarget.value as 'http' | 'stdio')}
                >
                  <option value="stdio">stdio</option>
                  <option value="http">Streamable HTTP</option>
                </select>
              </div>
              <Show
                when={mcpTransport() === 'stdio'}
                fallback={
                  <Input
                    dir="ltr"
                    placeholder="https://mcp.example.com/mcp"
                    value={mcpUrl()}
                    onValueChange={setMcpUrl}
                  />
                }
              >
                <div class="panabot-studio-row">
                  <Input
                    dir="ltr"
                    placeholder="Command (e.g. npx)"
                    value={mcpCommand()}
                    onValueChange={setMcpCommand}
                  />
                  <Input
                    dir="ltr"
                    placeholder="Args (e.g. -y @modelcontextprotocol/server-filesystem /tmp)"
                    value={mcpArgs()}
                    onValueChange={setMcpArgs}
                  />
                </div>
              </Show>
              <Button disabled={busy() || !mcpName().trim()} size="sm" type="submit">
                {copy().addServer}
              </Button>
            </form>

            <div class="panabot-studio-list">
              <For each={data()?.mcpServers ?? []}>
                {(srv) => (
                  <div class="panabot-studio-card">
                    <div class="panabot-studio-card-head">
                      <div>
                        <strong>{srv.name}</strong>{' '}
                        <span class="panabot-studio-muted">({srv.transport})</span>
                        <div class="panabot-studio-muted" dir="ltr">
                          {srv.transport === 'stdio'
                            ? `${srv.command ?? ''} ${(srv.args ?? []).join(' ')}`
                            : srv.url}
                        </div>
                      </div>
                      <div class="panabot-studio-row">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const res = await run<{
                              tools: Array<{ description?: string; name: string }>;
                            }>({ id: srv.id, type: 'listMcpTools' });
                            if (res) setMcpTools((cur) => ({ ...cur, [srv.id]: res.tools }));
                          }}
                        >
                          {copy().listTools}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void run({ id: srv.id, type: 'removeMcpServer' })}
                        >
                          {copy().delete}
                        </Button>
                      </div>
                    </div>
                    <Show when={mcpTools()[srv.id]?.length}>
                      <pre class="panabot-studio-pre" dir="ltr">
                        {(mcpTools()[srv.id] ?? [])
                          .map((t) => `- ${t.name}: ${t.description ?? ''}`)
                          .join('\n')}
                      </pre>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </div>

          <div class="panabot-studio-section">
            <div class="panabot-studio-row">
              <Button
                disabled={busy()}
                size="sm"
                variant="outline"
                onClick={async () => {
                  const res = await run<{ name: string } | null>({
                    botId: props.agent?.id,
                    type: 'importSkillDir',
                  });
                  if (res?.name) setStatus(`Imported skill: ${res.name}`);
                }}
              >
                {copy().importSkill}
              </Button>
              <Show when={props.agent}>
                {(agent) => (
                  <Button
                    disabled={busy()}
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const res = await run<{ path?: string; saved: boolean }>({
                        botId: agent().id,
                        type: 'exportAgentBundle',
                      });
                      if (res?.saved) setStatus(`Exported: ${res.path}`);
                    }}
                  >
                    {copy().exportAgent}
                  </Button>
                )}
              </Show>
              <Button
                disabled={busy()}
                size="sm"
                variant="outline"
                onClick={async () => {
                  const res = await run<{ bot: PanabotBot } | null>({ type: 'importAgentBundle' });
                  if (res?.bot) setStatus(`Imported agent: ${res.bot.name}`);
                }}
              >
                {copy().importAgent}
              </Button>
              <Button
                disabled={busy()}
                size="sm"
                variant="outline"
                onClick={async () => {
                  const res = await run<{ report: string }>({ type: 'exportDiagnostics' });
                  if (res?.report) setDiagText(res.report);
                }}
              >
                {copy().diagnosticsReport}
              </Button>
            </div>
            <Show when={diagText()}>
              <pre class="panabot-studio-pre" dir="ltr">
                {diagText()}
              </pre>
            </Show>
          </div>
        </Show>

        <Show when={tab() === 'email_sites'}>
          <div class="panabot-studio-section">
            <h3>{copy().addAccount}</h3>
            <form
              class="panabot-studio-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!emailAddr().trim() || !imapHost().trim() || !smtpHost().trim()) return;
                void run({
                  address: emailAddr().trim(),
                  imapHost: imapHost().trim(),
                  label: emailLabel().trim() || emailAddr().trim(),
                  smtpHost: smtpHost().trim(),
                  type: 'addEmailAccount',
                  username: emailUser().trim() || emailAddr().trim(),
                }).then(() => {
                  setEmailLabel('');
                  setEmailAddr('');
                  setImapHost('');
                  setSmtpHost('');
                  setEmailUser('');
                });
              }}
            >
              <div class="panabot-studio-row">
                <Input placeholder="Label" value={emailLabel()} onValueChange={setEmailLabel} />
                <Input
                  dir="ltr"
                  placeholder="you@domain.com"
                  value={emailAddr()}
                  onValueChange={setEmailAddr}
                />
                <Input
                  dir="ltr"
                  placeholder="Username"
                  value={emailUser()}
                  onValueChange={setEmailUser}
                />
              </div>
              <div class="panabot-studio-row">
                <Input
                  dir="ltr"
                  placeholder="IMAP host (imap.domain.com)"
                  value={imapHost()}
                  onValueChange={setImapHost}
                />
                <Input
                  dir="ltr"
                  placeholder="SMTP host (smtp.domain.com)"
                  value={smtpHost()}
                  onValueChange={setSmtpHost}
                />
                <Button disabled={busy() || !emailAddr().trim()} size="sm" type="submit">
                  {copy().addAccount}
                </Button>
              </div>
            </form>
            <div class="panabot-studio-list">
              <For each={data()?.emailAccounts ?? []}>
                {(acct) => (
                  <div class="panabot-studio-card panabot-studio-card-head">
                    <div>
                      <strong>{acct.label}</strong> ({acct.address})
                      <div class="panabot-studio-muted" dir="ltr">
                        IMAP: {acct.imapHost} · SMTP: {acct.smtpHost}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void run({ id: acct.id, type: 'removeEmailAccount' })}
                    >
                      {copy().delete}
                    </Button>
                  </div>
                )}
              </For>
            </div>
          </div>

          <div class="panabot-studio-section">
            <div class="panabot-studio-card-head">
              <h3>Sites</h3>
              <Button
                disabled={busy()}
                size="sm"
                variant="ghost"
                onClick={() => void run({ type: 'stopSitePreviews' })}
              >
                {copy().stopPreviews}
              </Button>
            </div>
            <div class="panabot-studio-list">
              <For each={data()?.sites ?? []}>
                {(site) => (
                  <div class="panabot-studio-card panabot-studio-card-head">
                    <div>
                      <strong dir="auto">{site.title}</strong> ({site.slug}) — {site.status}
                      <Show when={site.publicUrl || site.previewUrl}>
                        <div class="panabot-studio-muted" dir="ltr">
                          {site.publicUrl || site.previewUrl}
                        </div>
                      </Show>
                    </div>
                    <div class="panabot-studio-row">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const res = await run<{ url: string }>({
                            slug: site.slug,
                            type: 'previewSite',
                          });
                          if (res?.url) setStatus(`Preview: ${res.url}`);
                        }}
                      >
                        {copy().openPreview}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void run({ slug: site.slug, type: 'publishSite' })}
                      >
                        {copy().publish}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void run({ slug: site.slug, type: 'deleteSite' })}
                      >
                        {copy().delete}
                      </Button>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={tab() === 'local_api'}>
          <div class="panabot-studio-section">
            <h3>{copy().localApiTab}</h3>
            <div class="panabot-studio-row">
              <Show
                when={data()?.localApi.running}
                fallback={
                  <Button
                    disabled={busy()}
                    size="sm"
                    onClick={() => void run({ type: 'startLocalApi' })}
                  >
                    {copy().startApi}
                  </Button>
                }
              >
                <Button
                  disabled={busy()}
                  size="sm"
                  variant="outline"
                  onClick={() => void run({ type: 'stopLocalApi' })}
                >
                  {copy().stopApi}
                </Button>
              </Show>
              <Button
                disabled={busy()}
                size="sm"
                variant="outline"
                onClick={async () => {
                  const res = await run<{ path?: string; saved: boolean }>({
                    type: 'exportScheduleIcs',
                  });
                  if (res?.saved) setStatus(`Saved ICS: ${res.path}`);
                }}
              >
                {copy().calendarExport}
              </Button>
            </div>
            <Show when={data()?.localApi.running && data()?.localApi.url}>
              <pre class="panabot-studio-pre" dir="ltr">
                {`URL: ${data()?.localApi.url}\nBearer Token: ${data()?.localApi.token}\n\ncurl -H "Authorization: Bearer ${data()?.localApi.token}" ${data()?.localApi.url}/v1/bots`}
              </pre>
            </Show>
          </div>

          <div class="panabot-studio-section">
            <h3>{copy().waitsTitle}</h3>
            <div class="panabot-studio-list">
              <For each={data()?.eventWaits ?? []}>
                {(wait) => (
                  <div class="panabot-studio-card panabot-studio-card-head">
                    <div>
                      <strong>{wait.provider}</strong> — <span dir="auto">{wait.description}</span>
                      <div class="panabot-studio-muted" dir="ltr">
                        pattern: {wait.matchPattern}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void run({ id: wait.id, type: 'closeEventWait' })}
                    >
                      {copy().closeWait}
                    </Button>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={tab() === 'crm'}>
          <div class="panabot-studio-section">
            <div class="panabot-studio-card-head">
              <h3>{copy().crmTab}</h3>
              <Button
                disabled={busy()}
                size="sm"
                variant="outline"
                onClick={async () => {
                  const res = await run<{ count: number } | null>({ type: 'importNordPassCsv' });
                  if (res) setStatus(`Parsed ${res.count} NordPass entries`);
                }}
              >
                {copy().importNordPass}
              </Button>
            </div>
            <form
              class="panabot-studio-form"
              onSubmit={(e) => {
                e.preventDefault();
                const contactId = props.state.snapshot.contacts[0]?.id || 'general';
                if (!crmTitle().trim()) return;
                void run({
                  amount: crmAmount() ? Number(crmAmount()) : undefined,
                  contactId,
                  currency: crmCurrency().trim() || 'USD',
                  kind: crmKind(),
                  title: crmTitle().trim(),
                  type: 'upsertCrmRecord',
                }).then(() => {
                  setCrmTitle('');
                  setCrmAmount('');
                });
              }}
            >
              <div class="panabot-studio-row">
                <select
                  class="panabot-studio-select"
                  value={crmKind()}
                  onChange={(e) =>
                    setCrmKind(e.currentTarget.value as 'metadata' | 'payment_plan' | 'proposal')
                  }
                >
                  <option value="proposal">Proposal</option>
                  <option value="payment_plan">Payment Plan</option>
                  <option value="metadata">Metadata</option>
                </select>
                <Input placeholder="Title" value={crmTitle()} onValueChange={setCrmTitle} />
                <Input
                  dir="ltr"
                  placeholder="Amount"
                  value={crmAmount()}
                  onValueChange={setCrmAmount}
                />
                <Input
                  dir="ltr"
                  placeholder="USD"
                  value={crmCurrency()}
                  onValueChange={setCrmCurrency}
                />
                <Button disabled={busy() || !crmTitle().trim()} size="sm" type="submit">
                  +
                </Button>
              </div>
            </form>
            <div class="panabot-studio-list">
              <For each={data()?.crmRecords ?? []}>
                {(rec) => (
                  <div class="panabot-studio-card panabot-studio-card-head">
                    <div>
                      <strong>
                        {String(rec.payload.title || rec.kind)} ({rec.status})
                      </strong>
                      <Show when={rec.amount !== undefined}>
                        <span class="panabot-studio-muted" dir="ltr">
                          {' '}
                          · {rec.amount} {rec.currency ?? 'USD'}
                        </span>
                      </Show>
                    </div>
                    <Show when={rec.kind === 'proposal' && rec.status === 'draft'}>
                      <div class="panabot-studio-row">
                        <Button
                          size="sm"
                          onClick={() =>
                            void run({ approved: true, id: rec.id, type: 'decideCrmProposal' })
                          }
                        >
                          {copy().approve}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void run({ approved: false, id: rec.id, type: 'decideCrmProposal' })
                          }
                        >
                          {copy().reject}
                        </Button>
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>
    </section>
  );
}
