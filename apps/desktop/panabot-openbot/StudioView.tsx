import { Button, Input } from '@openbot/ui';
import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';

import type {
  PanabotBot,
  PanabotParityAction,
  PanabotParityState,
} from '../src/common/panabot/contracts';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';
import { VisualFrame } from './VisualFrame';

type StudioTab =
  'crm' | 'dashboards' | 'email_sites' | 'local_api' | 'mcp' | 'system' | 'vault_memory';

interface StudioCopy {
  actionFailed: string;
  addAccount: string;
  addCardEmpty: string;
  addServer: string;
  amountPlaceholder: string;
  approve: string;
  argsPlaceholder: string;
  back: string;
  calendarExport: string;
  closeWait: string;
  commandPlaceholder: string;
  connect: string;
  connectCode: string;
  contactGeneral: string;
  crmTab: string;
  dashboardsTab: string;
  delete: string;
  diagnose: string;
  diagnosticsReport: string;
  emailAddrPlaceholder: string;
  emailLabelPlaceholder: string;
  emailPasswordPlaceholder: string;
  emailSitesTab: string;
  emailUserPlaceholder: string;
  exportAgent: string;
  exportedPrefix: string;
  fullControl: string;
  hideToken: string;
  hostRemote: string;
  imapPlaceholder: string;
  importAgent: string;
  importedAgentPrefix: string;
  importedNordPassPrefix: string;
  importedSkillPrefix: string;
  importNordPass: string;
  importSkill: string;
  killSwitch: string;
  kindMetadata: string;
  kindPaymentPlan: string;
  kindProposal: string;
  listTools: string;
  loading: string;
  localApiTab: string;
  mcpNamePlaceholder: string;
  mcpTab: string;
  none: string;
  openPreview: string;
  patternLabel: string;
  permissionsTitle: string;
  previewPrefix: string;
  publish: string;
  readWorkspace: string;
  refresh: string;
  reject: string;
  remoteTitle: string;
  revealToken: string;
  savedIcsPrefix: string;
  sitesTitle: string;
  smtpPlaceholder: string;
  startApi: string;
  stopApi: string;
  stopPreviews: string;
  stopRemote: string;
  systemTab: string;
  tablesTitle: string;
  title: string;
  titlePlaceholder: string;
  visualsTitle: string;
  waitsTitle: string;
}

function studioCopy(locale: string): StudioCopy {
  if (locale.startsWith('fa')) {
    return {
      actionFailed: 'عملیات ناموفق بود. لطفاً ورودی‌ها را بررسی کنید.',
      addAccount: 'افزودن اکانت ایمیل',
      addCardEmpty: 'هنوز کارتی ساخته نشده است. از ایجنت بخواهید داشبورد یا نمودار بسازد.',
      addServer: 'افزودن سرور MCP',
      amountPlaceholder: 'مبلغ',
      approve: 'تأیید',
      argsPlaceholder: 'آرگومان‌ها (مثلاً -y @modelcontextprotocol/server-filesystem /tmp)',
      back: 'بازگشت به گفتگو',
      calendarExport: 'خروجی تقویم (.ics)',
      closeWait: 'بستن انتظار',
      commandPlaceholder: 'دستور (مثلاً npx)',
      connect: 'اتصال',
      connectCode: 'کد جفت‌سازی میزبان',
      contactGeneral: 'عمومی',
      crmTab: 'CRM پیشرفته',
      dashboardsTab: 'داشبورد و ویژوال',
      delete: 'حذف',
      diagnose: 'تست سلامت کنترل دسکتاپ',
      diagnosticsReport: 'گزارش عیب‌یابی (حذف اطلاعات حساس)',
      emailAddrPlaceholder: 'ایمیل (you@domain.com)',
      emailLabelPlaceholder: 'برچسب اکانت',
      emailPasswordPlaceholder: 'رمز عبور / App Password (اختیاری)',
      emailSitesTab: 'ایمیل و سایت‌ها',
      emailUserPlaceholder: 'نام کاربری',
      exportAgent: 'خروجی بسته ایجنت (.zip)',
      exportedPrefix: 'ذخیره شد:',
      fullControl: 'کنترل کامل',
      hideToken: 'مخفی کردن توکن',
      hostRemote: 'میزبانی این سیستم (LAN)',
      imapPlaceholder: 'سرور IMAP (imap.domain.com)',
      importAgent: 'ورود بسته ایجنت (.zip)',
      importNordPass: 'ورود CSV از NordPass به Vault',
      importSkill: 'ورود پوشه مهارت (SKILL.md)',
      importedAgentPrefix: 'ایجنت وارد شد:',
      importedNordPassPrefix: 'تعداد رمزهای ذخیره‌شده در Vault:',
      importedSkillPrefix: 'مهارت وارد شد:',
      killSwitch: 'توقف فوری همه دسترسی‌ها (Shift+Esc)',
      kindMetadata: 'یادداشت / متادیتا',
      kindPaymentPlan: 'برنامه پرداخت',
      kindProposal: 'پیشنهاد مالی',
      listTools: 'ابزارها',
      loading: 'در حال بارگذاری...',
      localApiTab: 'API محلی و رویدادها',
      mcpNamePlaceholder: 'نام سرور',
      mcpTab: 'MCP محلی و مهارت‌ها',
      none: 'غیرفعال',
      openPreview: 'پیش‌نمایش محلی',
      patternLabel: 'الگو:',
      permissionsTitle: 'سطح دسترسی سشن به سیستم و شل',
      previewPrefix: 'پیش‌نمایش:',
      publish: 'انتشار',
      readWorkspace: 'خواندن + پوشه کاری',
      refresh: 'بروزرسانی',
      reject: 'رد',
      remoteTitle: 'کنترل دسکتاپ ریموت روی شبکه محلی (TLS-PSK)',
      revealToken: 'نمایش توکن',
      savedIcsPrefix: 'فایل تقویم ذخیره شد:',
      sitesTitle: 'سایت‌های استاتیک',
      smtpPlaceholder: 'سرور SMTP (smtp.domain.com)',
      startApi: 'شروع API محلی',
      stopApi: 'توقف API محلی',
      stopPreviews: 'توقف همه پیش‌نمایش‌ها',
      stopRemote: 'توقف میزبانی',
      systemTab: 'دسترسی و سیستم',
      tablesTitle: 'جدول‌های داده',
      title: 'مرکز کنترل و ابزارهای پیشرفته PanaBot',
      titlePlaceholder: 'عنوان',
      visualsTitle: 'ویژوال‌های HTML اخیر',
      waitsTitle: 'رویدادهای در حال انتظار (Webhook)',
    };
  }
  if (locale.startsWith('fr')) {
    return {
      actionFailed: 'Échec de l’opération. Vérifiez les champs saisis.',
      addAccount: 'Ajouter un compte e-mail',
      addCardEmpty: 'Aucune carte pour le moment. Demandez à un agent de créer un tableau de bord.',
      addServer: 'Ajouter un serveur MCP',
      amountPlaceholder: 'Montant',
      approve: 'Approuver',
      argsPlaceholder: 'Arguments (ex. -y @modelcontextprotocol/server-filesystem /tmp)',
      back: 'Retour au chat',
      calendarExport: 'Exporter le calendrier (.ics)',
      closeWait: 'Fermer',
      commandPlaceholder: 'Commande (ex. npx)',
      connect: 'Connecter',
      connectCode: 'Code de jumelage',
      contactGeneral: 'Général',
      crmTab: 'CRM avancé',
      dashboardsTab: 'Tableaux & Visuels',
      delete: 'Supprimer',
      diagnose: 'Diagnostiquer le contrôle bureau',
      diagnosticsReport: 'Rapport de diagnostic anonymisé',
      emailAddrPlaceholder: 'Adresse (vous@domaine.com)',
      emailLabelPlaceholder: 'Libellé du compte',
      emailPasswordPlaceholder: 'Mot de passe / App Password (optionnel)',
      emailSitesTab: 'E-mail & Sites',
      emailUserPlaceholder: 'Nom d’utilisateur',
      exportAgent: 'Exporter l’agent (.zip)',
      exportedPrefix: 'Exporté :',
      fullControl: 'Contrôle total',
      hideToken: 'Masquer le jeton',
      hostRemote: 'Héberger ce PC (LAN)',
      imapPlaceholder: 'Hôte IMAP (imap.domaine.com)',
      importAgent: 'Importer un agent (.zip)',
      importNordPass: 'Importer CSV NordPass dans le coffre',
      importSkill: 'Importer dossier SKILL.md',
      importedAgentPrefix: 'Agent importé :',
      importedNordPassPrefix: 'Identifiants enregistrés dans le coffre :',
      importedSkillPrefix: 'Compétence importée :',
      killSwitch: 'Arrêt d’urgence (Shift+Esc)',
      kindMetadata: 'Métadonnées',
      kindPaymentPlan: 'Plan de paiement',
      kindProposal: 'Proposition',
      listTools: 'Outils',
      loading: 'Chargement...',
      localApiTab: 'API locale & Événements',
      mcpNamePlaceholder: 'Nom du serveur',
      mcpTab: 'MCP local & Compétences',
      none: 'Désactivé',
      openPreview: 'Aperçu local',
      patternLabel: 'Motif :',
      permissionsTitle: 'Permissions système & shell de la session',
      previewPrefix: 'Aperçu :',
      publish: 'Publier',
      readWorkspace: 'Lecture + espace',
      refresh: 'Actualiser',
      reject: 'Refuser',
      remoteTitle: 'Contrôle bureau à distance LAN (TLS-PSK)',
      revealToken: 'Afficher le jeton',
      savedIcsPrefix: 'Calendrier enregistré :',
      sitesTitle: 'Sites statiques',
      smtpPlaceholder: 'Hôte SMTP (smtp.domaine.com)',
      startApi: 'Démarrer API locale',
      stopApi: 'Arrêter API locale',
      stopPreviews: 'Arrêter les aperçus',
      stopRemote: 'Arrêter l’hôte',
      systemTab: 'Système & Accès',
      tablesTitle: 'Tables de données',
      title: 'Centre de contrôle PanaBot',
      titlePlaceholder: 'Titre',
      visualsTitle: 'Visuels HTML récents',
      waitsTitle: 'Événements en attente (Webhooks)',
    };
  }
  return {
    actionFailed: 'Operation failed. Please check your inputs and try again.',
    addAccount: 'Add Email Account',
    addCardEmpty: 'No dashboard cards yet. Ask an agent to create a chart, metric, or visual.',
    addServer: 'Add MCP Server',
    amountPlaceholder: 'Amount',
    approve: 'Approve',
    argsPlaceholder: 'Args (e.g. -y @modelcontextprotocol/server-filesystem /tmp)',
    back: 'Back to Chat',
    calendarExport: 'Export Schedule (.ics)',
    closeWait: 'Close Wait',
    commandPlaceholder: 'Command (e.g. npx)',
    connect: 'Connect',
    connectCode: 'Host Pairing Code',
    contactGeneral: 'General',
    crmTab: 'Advanced CRM',
    dashboardsTab: 'Dashboards & Visuals',
    delete: 'Delete',
    diagnose: 'Run Desktop Control Diagnostics',
    diagnosticsReport: 'Build Redacted Diagnostics',
    emailAddrPlaceholder: 'you@domain.com',
    emailLabelPlaceholder: 'Label',
    emailPasswordPlaceholder: 'Password / App Password (optional)',
    emailSitesTab: 'Email & Sites',
    emailUserPlaceholder: 'Username',
    exportAgent: 'Export Agent (.zip)',
    exportedPrefix: 'Exported:',
    fullControl: 'Full Control',
    hideToken: 'Hide Token',
    hostRemote: 'Host This PC (LAN)',
    imapPlaceholder: 'IMAP host (imap.domain.com)',
    importAgent: 'Import Agent (.zip)',
    importNordPass: 'Import NordPass CSV to Vault',
    importSkill: 'Import Skill Folder (SKILL.md)',
    importedAgentPrefix: 'Imported agent:',
    importedNordPassPrefix: 'Saved credentials to Vault:',
    importedSkillPrefix: 'Imported skill:',
    killSwitch: 'Kill Switch (Shift+Esc)',
    kindMetadata: 'Metadata',
    kindPaymentPlan: 'Payment Plan',
    kindProposal: 'Proposal',
    listTools: 'Inspect Tools',
    loading: 'Loading...',
    localApiTab: 'Local API & Events',
    mcpNamePlaceholder: 'Server name',
    mcpTab: 'Local MCP & Skills',
    none: 'Off',
    openPreview: 'Preview Local',
    patternLabel: 'Pattern:',
    permissionsTitle: 'Session System & Shell Permissions',
    previewPrefix: 'Preview:',
    publish: 'Publish',
    readWorkspace: 'Read & Workspace',
    refresh: 'Refresh',
    reject: 'Reject',
    remoteTitle: 'Encrypted LAN Remote Desktop Control (TLS-PSK)',
    revealToken: 'Reveal Token',
    savedIcsPrefix: 'Saved ICS:',
    sitesTitle: 'Static Sites',
    smtpPlaceholder: 'SMTP host (smtp.domain.com)',
    startApi: 'Start Local API',
    stopApi: 'Stop Local API',
    stopPreviews: 'Stop All Previews',
    stopRemote: 'Stop Hosting',
    systemTab: 'System & Access',
    tablesTitle: 'Data Tables',
    title: 'PanaBot Control Center',
    titlePlaceholder: 'Title',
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
  const [computerDiag, setComputerDiag] = createSignal<string>();
  const [reportText, setReportText] = createSignal<string>();
  const [showApiToken, setShowApiToken] = createSignal(false);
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
  const [emailPassword, setEmailPassword] = createSignal('');

  // CRM form
  const [crmContactId, setCrmContactId] = createSignal('');
  const [crmTitle, setCrmTitle] = createSignal('');
  const [crmKind, setCrmKind] = createSignal<'metadata' | 'payment_plan' | 'proposal'>('proposal');
  const [crmAmount, setCrmAmount] = createSignal('');
  const [crmCurrency, setCrmCurrency] = createSignal('USD');

  // Vault & Memory state
  const [vaultName, setVaultName] = createSignal('');
  const [vaultValue, setVaultValue] = createSignal('');
  const [memorySearch, setMemorySearch] = createSignal('');
  const [newMemoryContent, setNewMemoryContent] = createSignal('');
  const [newMemoryKind, setNewMemoryKind] = createSignal<'context' | 'preference'>('context');

  const memoryBadgeLabel = (mem: NonNullable<PanabotParityState['memories']>[number]) => {
    const isFa = props.state.locale.startsWith('fa');
    const isFr = props.state.locale.startsWith('fr');
    if (mem.source === 'panachat') {
      switch (mem.layer) {
        case 'preference': {
          return isFa ? 'ترجیح' : isFr ? 'Préférence' : 'Preference';
        }
        case 'identity': {
          return isFa ? 'هویت' : isFr ? 'Identité' : 'Identity';
        }
        case 'experience': {
          return isFa ? 'تجربه' : isFr ? 'Expérience' : 'Experience';
        }
        case 'activity': {
          return isFa ? 'فعالیت' : isFr ? 'Activité' : 'Activity';
        }
        default: {
          return isFa ? 'زمینه' : isFr ? 'Contexte' : 'Context';
        }
      }
    }
    return isFa ? 'محلی' : isFr ? 'Local' : 'Local';
  };

  let generation = 0;
  let alive = true;
  onCleanup(() => {
    alive = false;
    generation++;
  });

  const actionErrorMessage = (error: unknown) => {
    const raw = error instanceof Error ? error.message : String(error ?? '');
    const isFa = props.state.locale.startsWith('fa');
    const isFr = props.state.locale.startsWith('fr');
    if (raw.includes('PANABOT_MEMORY_DISABLED')) {
      return isFa
        ? 'حافظه در تنظیمات پاناچت غیرفعال است. ابتدا از تنظیمات آن را فعال کنید.'
        : isFr
          ? 'La mémoire est désactivée dans les paramètres PanaChat.'
          : 'Memory is disabled in PanaChat settings. Enable it first to save shared notes.';
    }
    if (raw.includes('PANABOT_MEMORY_SENSITIVE')) {
      return isFa
        ? 'امکان ذخیره رمز، توکن یا اطلاعات محرمانه در حافظه مشترک وجود ندارد. از خزانه امن رمزها استفاده کنید.'
        : isFr
          ? 'Impossible d’enregistrer des secrets ou mots de passe dans la mémoire partagée.'
          : 'Secrets or credentials cannot be stored in shared memory. Use the Secure Vault instead.';
    }
    if (raw.includes('PANABOT_MEMORY_SAVE_FAILED')) {
      return isFa
        ? 'ذخیره در سرور حافظه پاناچت ناموفق بود. اتصال اینترنت را بررسی کنید.'
        : isFr
          ? 'Échec de l’enregistrement sur le serveur de mémoire PanaChat.'
          : 'Could not save to PanaChat memory server. Check your connection and try again.';
    }
    if (raw.includes('PANABOT_KEYCHAIN_UNAVAILABLE')) {
      return isFa
        ? 'ذخیره‌سازی امن سیستم‌عامل (Keychain / DPAPI) در دسترس نیست.'
        : isFr
          ? 'Le stockage sécurisé du système est indisponible.'
          : 'OS secure storage (Keychain / DPAPI) is unavailable on this host.';
    }
    return copy().actionFailed;
  };

  async function refresh(options?: { freshMemories?: boolean; includeMemories?: boolean }) {
    const req = ++generation;
    const wantMemories = options?.includeMemories ?? tab() === 'vault_memory';
    setBusy(true);
    try {
      const next = await props.client.request<PanabotParityState | null>({
        botId: props.agent?.id,
        freshMemories: options?.freshMemories === true,
        includeMemories: wantMemories,
        type: 'parityState',
      });
      if (!alive || req !== generation) return;
      setData(next);
    } catch (error) {
      if (alive && req === generation) setStatus(actionErrorMessage(error));
    } finally {
      if (alive && req === generation) setBusy(false);
    }
  }

  async function run<T = unknown>(
    action: PanabotParityAction,
  ): Promise<{ ok: false } | { ok: true; value: T }> {
    setBusy(true);
    setStatus(undefined);
    try {
      const value = await props.client.request<T>({
        action,
        botId: props.agent?.id,
        type: 'parityAction',
      });
      const touchesMemory = action.type === 'saveMemory' || action.type === 'deleteMemory';
      await refresh({
        freshMemories: touchesMemory,
        includeMemories: touchesMemory || tab() === 'vault_memory',
      });
      return { ok: true, value };
    } catch (error) {
      if (alive) setStatus(actionErrorMessage(error));
      return { ok: false };
    } finally {
      if (alive) setBusy(false);
    }
  }

  createEffect(
    () => `${props.agent?.id ?? ''}:${tab() === 'vault_memory' ? 'mem' : 'other'}`,
    () => {
      void refresh({ includeMemories: tab() === 'vault_memory' });
    },
  );

  const canConnectRemote = () =>
    Boolean(remoteCode().trim() && (props.agent?.id || props.state.snapshot.bots[0]?.id));
  const canAddMcp = () =>
    Boolean(
      mcpName().trim() && (mcpTransport() === 'stdio' ? mcpCommand().trim() : mcpUrl().trim()),
    );
  const canAddEmail = () => Boolean(emailAddr().trim() && imapHost().trim() && smtpHost().trim());

  const tabs: Array<{ id: StudioTab; label: () => string }> = [
    { id: 'dashboards', label: () => copy().dashboardsTab },
    { id: 'system', label: () => copy().systemTab },
    { id: 'mcp', label: () => copy().mcpTab },
    { id: 'email_sites', label: () => copy().emailSitesTab },
    { id: 'local_api', label: () => copy().localApiTab },
    { id: 'crm', label: () => copy().crmTab },
    {
      id: 'vault_memory',
      label: () =>
        props.state.locale.startsWith('fa')
          ? 'خزانه و حافظه'
          : props.state.locale.startsWith('fr')
            ? 'Coffre & Mémoire'
            : 'Vault & Memory',
    },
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
          <Button
            disabled={busy()}
            size="sm"
            variant="ghost"
            onClick={() =>
              void refresh({ freshMemories: true, includeMemories: tab() === 'vault_memory' })
            }
          >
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
            <button
              aria-selected={tab() === item.id}
              class="panabot-studio-tab"
              data-active={tab() === item.id ? '' : undefined}
              role="tab"
              type="button"
              onClick={() => setTab(item.id)}
            >
              {item.label()}
            </button>
          )}
        </For>
      </nav>

      <div class="panabot-studio-body">
        <Show when={tab() === 'dashboards'}>
          <div class="panabot-studio-section">
            <h3>{copy().dashboardsTab}</h3>
            <Show
              fallback={<p class="panabot-studio-empty">{copy().loading}</p>}
              when={!busy() || data() !== null}
            >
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
                            disabled={busy()}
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
                          <VisualFrame html={String(card.data.html)} title={card.title} />
                        </Show>
                      </article>
                    )}
                  </For>
                </div>
              </Show>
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
                          disabled={busy()}
                          size="sm"
                          variant="ghost"
                          onClick={() => void run({ id: visual.id, type: 'deleteHtmlVisual' })}
                        >
                          {copy().delete}
                        </Button>
                      </header>
                      <VisualFrame
                        height={Math.min(Math.max(visual.height ?? 320, 180), 640)}
                        html={visual.html}
                        title={visual.title}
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
                      disabled={busy()}
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        const res = await run<{
                          rows: Array<{ data: Record<string, unknown>; id: string }>;
                        }>({ tableName: tbl.tableName, type: 'queryDataTable' });
                        if (res.ok) setSelectedTable({ name: tbl.tableName, rows: res.value.rows });
                      }}
                    >
                      <bdi>{tbl.tableName}</bdi> ({tbl.count})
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
                    onClick={() => void run({ level, type: 'setPermission' })}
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
                  if (res.ok) {
                    setComputerDiag(
                      `status: ${res.value.ok ? 'OK' : 'NEEDS SETUP'}\ndisplayServer: ${res.value.displayServer}\n${res.value.details}`,
                    );
                  }
                }}
              >
                {copy().diagnose}
              </Button>
            </div>
            <Show when={computerDiag()}>
              <pre class="panabot-studio-pre" dir="ltr">
                {computerDiag()}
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
                      disabled={busy()}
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
              class="panabot-studio-inline-form"
              onSubmit={async (e) => {
                e.preventDefault();
                const code = remoteCode().trim();
                const botId = props.agent?.id || props.state.snapshot.bots[0]?.id;
                if (!code || !botId) return;
                const res = await run({ botId, code, type: 'connectRemote' });
                if (res.ok) setRemoteCode('');
              }}
            >
              <Input
                dir="auto"
                placeholder={copy().connectCode}
                value={remoteCode()}
                onValueChange={setRemoteCode}
              />
              <Button disabled={busy() || !canConnectRemote()} size="sm" type="submit">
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
              onSubmit={async (e) => {
                e.preventDefault();
                if (!canAddMcp()) return;
                const res = await run({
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
                });
                if (res.ok) {
                  setMcpName('');
                  setMcpCommand('');
                  setMcpArgs('');
                  setMcpUrl('');
                }
              }}
            >
              <div class="panabot-studio-form-grid" data-cols="2">
                <Input
                  dir="auto"
                  placeholder={copy().mcpNamePlaceholder}
                  value={mcpName()}
                  onValueChange={setMcpName}
                />
                <select
                  class="panabot-studio-select"
                  value={mcpTransport()}
                  onChange={(e) => setMcpTransport(e.currentTarget.value as 'http' | 'stdio')}
                >
                  <option selected={mcpTransport() === 'stdio'} value="stdio">
                    stdio
                  </option>
                  <option selected={mcpTransport() === 'http'} value="http">
                    Streamable HTTP
                  </option>
                </select>
              </div>
              <Show
                when={mcpTransport() === 'stdio'}
                fallback={
                  <Input
                    dir="auto"
                    placeholder="https://mcp.example.com/mcp"
                    value={mcpUrl()}
                    onValueChange={setMcpUrl}
                  />
                }
              >
                <div class="panabot-studio-form-grid" data-cols="2">
                  <Input
                    dir="auto"
                    placeholder={copy().commandPlaceholder}
                    value={mcpCommand()}
                    onValueChange={setMcpCommand}
                  />
                  <Input
                    dir="auto"
                    placeholder={copy().argsPlaceholder}
                    value={mcpArgs()}
                    onValueChange={setMcpArgs}
                  />
                </div>
              </Show>
              <div class="panabot-studio-form-actions">
                <Button disabled={busy() || !canAddMcp()} size="sm" type="submit">
                  {copy().addServer}
                </Button>
              </div>
            </form>

            <div class="panabot-studio-list">
              <For each={data()?.mcpServers ?? []}>
                {(srv) => (
                  <div class="panabot-studio-card">
                    <div class="panabot-studio-card-head">
                      <div>
                        <strong dir="auto">{srv.name}</strong>{' '}
                        <span class="panabot-studio-muted">
                          (<bdi>{srv.transport}</bdi>)
                        </span>
                        <div class="panabot-studio-muted">
                          <bdi dir="ltr">
                            {srv.transport === 'stdio'
                              ? `${srv.command ?? ''} ${(srv.args ?? []).join(' ')}`
                              : srv.url}
                          </bdi>
                        </div>
                      </div>
                      <div class="panabot-studio-row">
                        <Button
                          disabled={busy()}
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const res = await run<{
                              tools: Array<{ description?: string; name: string }>;
                            }>({ id: srv.id, type: 'listMcpTools' });
                            if (res.ok)
                              setMcpTools((cur) => ({ ...cur, [srv.id]: res.value.tools }));
                          }}
                        >
                          {copy().listTools}
                        </Button>
                        <Button
                          disabled={busy()}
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
            <h3>
              {props.state.locale.startsWith('fa')
                ? 'مهارت‌ها، بسته‌های ایجنت و عیب‌یابی'
                : props.state.locale.startsWith('fr')
                  ? 'Compétences, bundles et diagnostic'
                  : 'Skills, Agent Bundles & Diagnostics'}
            </h3>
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
                  if (res.ok && res.value?.name) {
                    setStatus(`${copy().importedSkillPrefix} ${res.value.name}`);
                  }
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
                      if (res.ok && res.value?.saved) {
                        setStatus(`${copy().exportedPrefix} ${res.value.path}`);
                      }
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
                  if (res.ok && res.value?.bot) {
                    setStatus(`${copy().importedAgentPrefix} ${res.value.bot.name}`);
                  }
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
                  if (res.ok && res.value?.report) setReportText(res.value.report);
                }}
              >
                {copy().diagnosticsReport}
              </Button>
            </div>
            <Show when={reportText()}>
              <pre class="panabot-studio-pre" dir="ltr">
                {reportText()}
              </pre>
            </Show>
          </div>
        </Show>

        <Show when={tab() === 'email_sites'}>
          <div class="panabot-studio-section">
            <h3>{copy().addAccount}</h3>
            <form
              class="panabot-studio-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!canAddEmail()) return;
                const res = await run({
                  address: emailAddr().trim(),
                  imapHost: imapHost().trim(),
                  label: emailLabel().trim() || emailAddr().trim(),
                  ...(emailPassword() ? { password: emailPassword() } : {}),
                  smtpHost: smtpHost().trim(),
                  type: 'addEmailAccount',
                  username: emailUser().trim() || emailAddr().trim(),
                });
                if (res.ok) {
                  setEmailLabel('');
                  setEmailAddr('');
                  setImapHost('');
                  setSmtpHost('');
                  setEmailUser('');
                  setEmailPassword('');
                }
              }}
            >
              <div class="panabot-studio-form-grid" data-cols="3">
                <Input
                  dir="auto"
                  placeholder={copy().emailLabelPlaceholder}
                  value={emailLabel()}
                  onValueChange={setEmailLabel}
                />
                <Input
                  dir="auto"
                  placeholder={copy().emailAddrPlaceholder}
                  value={emailAddr()}
                  onValueChange={setEmailAddr}
                />
                <Input
                  dir="auto"
                  placeholder={copy().emailUserPlaceholder}
                  value={emailUser()}
                  onValueChange={setEmailUser}
                />
                <Input
                  dir="auto"
                  placeholder={copy().imapPlaceholder}
                  value={imapHost()}
                  onValueChange={setImapHost}
                />
                <Input
                  dir="auto"
                  placeholder={copy().smtpPlaceholder}
                  value={smtpHost()}
                  onValueChange={setSmtpHost}
                />
                <Input
                  dir="auto"
                  placeholder={copy().emailPasswordPlaceholder}
                  type="password"
                  value={emailPassword()}
                  onValueChange={setEmailPassword}
                />
              </div>
              <div class="panabot-studio-form-actions">
                <Button disabled={busy() || !canAddEmail()} size="sm" type="submit">
                  {copy().addAccount}
                </Button>
              </div>
            </form>
            <div class="panabot-studio-list">
              <For each={data()?.emailAccounts ?? []}>
                {(acct) => (
                  <div class="panabot-studio-card panabot-studio-card-head">
                    <div>
                      <strong dir="auto">{acct.label}</strong> (<bdi>{acct.address}</bdi>)
                      <div class="panabot-studio-muted">
                        <bdi dir="ltr">
                          IMAP: {acct.imapHost} · SMTP: {acct.smtpHost}
                        </bdi>
                      </div>
                    </div>
                    <Button
                      disabled={busy()}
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
              <h3>{copy().sitesTitle}</h3>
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
                      <strong dir="auto">{site.title}</strong> (<bdi>{site.slug}</bdi>) —{' '}
                      <bdi>{site.status}</bdi>
                      <Show when={site.publicUrl || site.previewUrl}>
                        <div class="panabot-studio-muted">
                          <bdi dir="ltr">{site.publicUrl || site.previewUrl}</bdi>
                        </div>
                      </Show>
                    </div>
                    <div class="panabot-studio-row">
                      <Button
                        disabled={busy()}
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const res = await run<{ url: string }>({
                            slug: site.slug,
                            type: 'openSitePreview',
                          });
                          if (res.ok && res.value?.url) {
                            setStatus(`${copy().previewPrefix} ${res.value.url}`);
                          }
                        }}
                      >
                        {copy().openPreview}
                      </Button>
                      <Button
                        disabled={busy()}
                        size="sm"
                        variant="outline"
                        onClick={() => void run({ slug: site.slug, type: 'publishSite' })}
                      >
                        {copy().publish}
                      </Button>
                      <Button
                        disabled={busy()}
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
                  onClick={() => {
                    setShowApiToken(false);
                    void run({ type: 'stopLocalApi' });
                  }}
                >
                  {copy().stopApi}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setShowApiToken((v) => !v)}>
                  {showApiToken() ? copy().hideToken : copy().revealToken}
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
                  if (res.ok && res.value?.saved) {
                    setStatus(`${copy().savedIcsPrefix} ${res.value.path}`);
                  }
                }}
              >
                {copy().calendarExport}
              </Button>
            </div>
            <Show when={data()?.localApi.running && data()?.localApi.url}>
              <pre class="panabot-studio-pre" dir="ltr">
                {showApiToken()
                  ? `URL: ${data()?.localApi.url}\nBearer Token: ${data()?.localApi.token}\n\ncurl -H "Authorization: Bearer ${data()?.localApi.token}" ${data()?.localApi.url}/v1/bots`
                  : `URL: ${data()?.localApi.url}\nBearer Token: ••••••••••••••••••••••••`}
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
                      <strong>
                        <bdi dir="ltr">{wait.provider}</bdi>
                      </strong>{' '}
                      — <span dir="auto">{wait.description}</span>
                      <div class="panabot-studio-muted">
                        {copy().patternLabel} <bdi>{wait.matchPattern}</bdi>
                      </div>
                    </div>
                    <Button
                      disabled={busy()}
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
                  if (res.ok && res.value) {
                    setStatus(`${copy().importedNordPassPrefix} ${res.value.count}`);
                  }
                }}
              >
                {copy().importNordPass}
              </Button>
            </div>
            <form
              class="panabot-studio-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!crmTitle().trim()) return;
                const contactId =
                  crmContactId() || props.state.snapshot.contacts[0]?.id || 'general';
                const parsedAmount = crmAmount().trim() ? Number(crmAmount().trim()) : undefined;
                if (parsedAmount !== undefined && !Number.isFinite(parsedAmount)) {
                  setStatus(copy().actionFailed);
                  return;
                }
                const res = await run({
                  amount: parsedAmount,
                  contactId,
                  currency: crmCurrency().trim() || 'USD',
                  kind: crmKind(),
                  title: crmTitle().trim(),
                  type: 'upsertCrmRecord',
                });
                if (res.ok) {
                  setCrmTitle('');
                  setCrmAmount('');
                }
              }}
            >
              <div class="panabot-studio-form-grid" data-cols="3">
                <select
                  class="panabot-studio-select"
                  value={crmContactId() || props.state.snapshot.contacts[0]?.id || 'general'}
                  onChange={(e) => setCrmContactId(e.currentTarget.value)}
                >
                  <Show
                    fallback={<option value="general">{copy().contactGeneral}</option>}
                    when={props.state.snapshot.contacts.length > 0}
                  >
                    <For each={props.state.snapshot.contacts}>
                      {(contact) => (
                        <option
                          value={contact.id}
                          selected={
                            contact.id === (crmContactId() || props.state.snapshot.contacts[0]?.id)
                          }
                        >
                          {contact.name}
                        </option>
                      )}
                    </For>
                  </Show>
                </select>
                <select
                  class="panabot-studio-select"
                  value={crmKind()}
                  onChange={(e) =>
                    setCrmKind(e.currentTarget.value as 'metadata' | 'payment_plan' | 'proposal')
                  }
                >
                  <option selected={crmKind() === 'proposal'} value="proposal">
                    {copy().kindProposal}
                  </option>
                  <option selected={crmKind() === 'payment_plan'} value="payment_plan">
                    {copy().kindPaymentPlan}
                  </option>
                  <option selected={crmKind() === 'metadata'} value="metadata">
                    {copy().kindMetadata}
                  </option>
                </select>
                <Input
                  dir="auto"
                  placeholder={copy().titlePlaceholder}
                  value={crmTitle()}
                  onValueChange={setCrmTitle}
                />
                <Input
                  dir="auto"
                  placeholder={copy().amountPlaceholder}
                  type="number"
                  value={crmAmount()}
                  onValueChange={setCrmAmount}
                />
                <Input
                  dir="auto"
                  placeholder="USD"
                  value={crmCurrency()}
                  onValueChange={setCrmCurrency}
                />
                <div class="panabot-studio-form-actions">
                  <Button disabled={busy() || !crmTitle().trim()} size="sm" type="submit">
                    {props.state.locale.startsWith('fa')
                      ? 'افزودن رکورد'
                      : props.state.locale.startsWith('fr')
                        ? 'Ajouter'
                        : 'Add Record'}
                  </Button>
                </div>
              </div>
            </form>
            <div class="panabot-studio-list">
              <For each={data()?.crmRecords ?? []}>
                {(rec) => (
                  <div class="panabot-studio-card panabot-studio-card-head">
                    <div>
                      <strong dir="auto">
                        {String(rec.payload.title || rec.kind)} (<bdi>{rec.status}</bdi>)
                      </strong>
                      <Show when={rec.amount !== undefined}>
                        <span class="panabot-studio-muted">
                          {' '}
                          ·{' '}
                          <bdi dir="ltr">
                            {rec.amount} {rec.currency ?? 'USD'}
                          </bdi>
                        </span>
                      </Show>
                    </div>
                    <Show
                      when={
                        rec.kind === 'proposal' &&
                        (rec.status === 'pending_approval' || rec.status === 'draft')
                      }
                    >
                      <div class="panabot-studio-row">
                        <Button
                          disabled={busy()}
                          size="sm"
                          onClick={() =>
                            void run({ approved: true, id: rec.id, type: 'decideCrmProposal' })
                          }
                        >
                          {copy().approve}
                        </Button>
                        <Button
                          disabled={busy()}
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

        <Show when={tab() === 'vault_memory'}>
          <div class="panabot-studio-section">
            <h3>
              {props.state.locale.startsWith('fa')
                ? 'خزانه امن رمزها (Integration Vault)'
                : props.state.locale.startsWith('fr')
                  ? 'Coffre-fort de secrets (Vault)'
                  : 'Secure Secret Vault'}
            </h3>
            <Show
              when={data()?.vaultAvailable !== false}
              fallback={
                <p class="panabot-studio-muted">
                  {props.state.locale.startsWith('fa')
                    ? 'ذخیره‌سازی امن سیستم‌عامل (Keychain / DPAPI) در دسترس نیست.'
                    : props.state.locale.startsWith('fr')
                      ? 'Le stockage sécurisé du système est indisponible.'
                      : 'OS secure storage (Keychain / DPAPI) is unavailable on this host.'}
                </p>
              }
            >
              <div class="panabot-studio-form-grid" data-cols="2">
                <Input
                  dir="auto"
                  value={vaultName()}
                  placeholder={
                    props.state.locale.startsWith('fa')
                      ? 'نام کلید (مثلاً github-login)'
                      : 'Secret alias (e.g. github-login)'
                  }
                  onValueChange={setVaultName}
                />
                <Input
                  dir="auto"
                  type="password"
                  value={vaultValue()}
                  placeholder={
                    props.state.locale.startsWith('fa')
                      ? 'مقدار رمز / توکن'
                      : 'Secret value / token'
                  }
                  onValueChange={setVaultValue}
                />
              </div>
              <div class="panabot-studio-form-actions">
                <Button
                  disabled={busy() || !vaultName().trim() || !vaultValue()}
                  size="sm"
                  onClick={async () => {
                    const res = await run({
                      name: vaultName().trim(),
                      type: 'saveVaultSecret',
                      value: vaultValue(),
                    });
                    if (res.ok) {
                      setVaultName('');
                      setVaultValue('');
                    }
                  }}
                >
                  {props.state.locale.startsWith('fa')
                    ? 'ذخیره در خزانه'
                    : props.state.locale.startsWith('fr')
                      ? 'Enregistrer'
                      : 'Save Secret'}
                </Button>
                <Button
                  disabled={busy()}
                  size="sm"
                  variant="outline"
                  onClick={() => void run({ type: 'openWhatsApp' })}
                >
                  {props.state.locale.startsWith('fa')
                    ? 'باز کردن WhatsApp Web'
                    : props.state.locale.startsWith('fr')
                      ? 'Ouvrir WhatsApp Web'
                      : 'Open WhatsApp Web'}
                </Button>
              </div>
              <div class="panabot-studio-list">
                <For each={data()?.vaultSecrets ?? []}>
                  {(secretName) => (
                    <div class="panabot-studio-item">
                      <bdi dir="ltr">{secretName}</bdi>
                      <Button
                        disabled={busy()}
                        size="sm"
                        variant="ghost"
                        onClick={() => void run({ name: secretName, type: 'deleteVaultSecret' })}
                      >
                        {copy().delete}
                      </Button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <div class="panabot-studio-section">
            <div class="panabot-studio-card-head">
              <h3>
                {props.state.locale.startsWith('fa')
                  ? 'حافظه مشترک پاناچت و پانابات'
                  : props.state.locale.startsWith('fr')
                    ? 'Mémoire partagée PanaChat & PanaBot'
                    : 'Unified PanaChat & PanaBot Memory'}
              </h3>
              <div class="panabot-studio-actions">
                <span
                  class="panabot-memory-sync-pill"
                  data-synced={data()?.memorySync?.synced ? 'true' : 'false'}
                >
                  {data()?.memorySync?.synced
                    ? props.state.locale.startsWith('fa')
                      ? 'همگام با پاناچت'
                      : props.state.locale.startsWith('fr')
                        ? 'Synchronisé avec PanaChat'
                        : 'Synced with PanaChat'
                    : props.state.locale.startsWith('fa')
                      ? 'حالت محلی (آفلاین)'
                      : props.state.locale.startsWith('fr')
                        ? 'Mode local (hors ligne)'
                        : 'Local Mode (Offline)'}
                </span>
                <Button
                  disabled={busy()}
                  size="sm"
                  variant="outline"
                  onClick={() => void props.client.request({ type: 'openMemory' })}
                >
                  {props.state.locale.startsWith('fa')
                    ? 'باز کردن صفحه حافظه پاناچت'
                    : props.state.locale.startsWith('fr')
                      ? 'Ouvrir Mémoire PanaChat'
                      : 'Open PanaChat Memory'}
                </Button>
              </div>
            </div>
            <p class="panabot-studio-muted">
              {props.state.locale.startsWith('fa')
                ? 'همه حافظه‌های پاناچت و پانابات در فضای شخصی و سازمانی یکپارچه هستند؛ هر موردی که اینجا یا در گفتگوها ذخیره یا حذف شود در هر دو بخش همگام می‌شود.'
                : props.state.locale.startsWith('fr')
                  ? 'Les mémoires PanaChat et PanaBot sont unifiées et synchronisées dans tous vos espaces.'
                  : 'PanaChat and PanaBot share one unified memory across personal and organization workspaces. Anything saved or removed here syncs immediately across both.'}
            </p>
            <div class="panabot-studio-form-grid" data-cols="2">
              <Input
                dir="auto"
                value={newMemoryContent()}
                placeholder={
                  props.state.locale.startsWith('fa')
                    ? 'افزودن یادداشت به حافظه مشترک (مثلاً: پاسخ‌ها همیشه خلاصه و فارسی باشد)...'
                    : props.state.locale.startsWith('fr')
                      ? 'Ajouter une note à la mémoire partagée...'
                      : 'Add a note to shared memory...'
                }
                onValueChange={setNewMemoryContent}
              />
              <select
                class="panabot-studio-select"
                value={newMemoryKind()}
                onChange={(e) =>
                  setNewMemoryKind(e.currentTarget.value as 'context' | 'preference')
                }
              >
                <option value="context">
                  {props.state.locale.startsWith('fa')
                    ? 'زمینه و اطلاعات (Context)'
                    : props.state.locale.startsWith('fr')
                      ? 'Contexte'
                      : 'Context'}
                </option>
                <option value="preference">
                  {props.state.locale.startsWith('fa')
                    ? 'ترجیح و سبک پاسخ (Preference)'
                    : props.state.locale.startsWith('fr')
                      ? 'Préférence'
                      : 'Preference'}
                </option>
              </select>
            </div>
            <div class="panabot-studio-form-actions">
              <Button
                disabled={busy() || !newMemoryContent().trim()}
                size="sm"
                onClick={async () => {
                  const res = await run({
                    content: newMemoryContent().trim(),
                    kind: newMemoryKind(),
                    type: 'saveMemory',
                  });
                  if (res.ok) setNewMemoryContent('');
                }}
              >
                {props.state.locale.startsWith('fa')
                  ? 'ذخیره در حافظه مشترک'
                  : props.state.locale.startsWith('fr')
                    ? 'Enregistrer dans la mémoire'
                    : 'Save to Shared Memory'}
              </Button>
            </div>
            <div class="panabot-studio-inline-form">
              <Input
                dir="auto"
                value={memorySearch()}
                placeholder={
                  props.state.locale.startsWith('fa')
                    ? 'جستجو در حافظه‌های مشترک...'
                    : props.state.locale.startsWith('fr')
                      ? 'Rechercher dans les mémoires...'
                      : 'Search shared memories...'
                }
                onValueChange={setMemorySearch}
              />
            </div>
            <div class="panabot-studio-list">
              <Show
                when={(data()?.memories ?? []).length > 0}
                fallback={
                  <p class="panabot-studio-empty">
                    {props.state.locale.startsWith('fa')
                      ? 'هنوز حافظه‌ای ثبت نشده است. از فرم بالا یا گفتگوهای پاناچت/پانابات حافظه اضافه کنید.'
                      : props.state.locale.startsWith('fr')
                        ? 'Aucune mémoire enregistrée pour le moment.'
                        : 'No memories saved yet. Add one above or mention a preference in chat.'}
                  </p>
                }
              >
                <For
                  each={(data()?.memories ?? []).filter((m) => {
                    const q = memorySearch().trim().toLowerCase();
                    if (!q) return true;
                    return (
                      m.content.toLowerCase().includes(q) ||
                      (m.title?.toLowerCase().includes(q) ?? false) ||
                      (m.layer?.toLowerCase().includes(q) ?? false) ||
                      m.scopeKind.toLowerCase().includes(q) ||
                      m.tags.some((t) => t.toLowerCase().includes(q))
                    );
                  })}
                >
                  {(mem) => (
                    <div class="panabot-studio-item">
                      <div>
                        <span class="panabot-memory-badge" data-source={mem.source ?? 'local'}>
                          {memoryBadgeLabel(mem)}
                        </span>{' '}
                        <Show when={mem.title && mem.title !== mem.content}>
                          <strong dir="auto">{mem.title}</strong>
                          {' — '}
                        </Show>
                        <span dir="auto">{mem.content}</span>
                        <Show when={mem.tags.length > 0}>
                          <span class="panabot-studio-muted"> · {mem.tags.join(', ')}</span>
                        </Show>
                      </div>
                      <Button
                        disabled={busy()}
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void run({
                            id: mem.id,
                            ...(mem.layer ? { layer: mem.layer } : {}),
                            ...(mem.source ? { source: mem.source } : {}),
                            type: 'deleteMemory',
                          })
                        }
                      >
                        {copy().delete}
                      </Button>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </div>
        </Show>
      </div>
    </section>
  );
}
