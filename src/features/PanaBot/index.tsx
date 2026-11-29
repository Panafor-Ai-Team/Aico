'use client';

import { Flexbox, Icon, Text } from '@lobehub/ui';
import { Button, Select, Tabs } from '@lobehub/ui/base-ui';
import {
  BookOpenIcon,
  BotIcon,
  CableIcon,
  CalendarClockIcon,
  GlobeIcon,
  ListTodoIcon,
  MonitorIcon,
  PanelsTopLeftIcon,
  UsersIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useUserStore } from '@/store/user';

import BotWorkspace from './BotWorkspace';
import { getPanabotBridge, type PanabotBootstrap, type PanabotScope } from './bridge';
import BrowserPanel from './browser/BrowserPanel';
import DevicePanel from './device/DevicePanel';
import IntegrationsPanel from './integrations/IntegrationsPanel';
import Library, { type LibraryKind } from './Library';
import { MissionQueue } from './MissionQueue';
import { styles } from './styles';
import { useBotSession } from './useBotSession';
import { useLocalWorkspace } from './useLocalWorkspace';
import { WorkspaceToolsPanel } from './workspaceTools/WorkspaceToolsPanel';

type Section = 'bots' | 'browser' | 'device' | 'integrations' | 'tasks' | 'tools' | LibraryKind;
const sections: Section[] = [
  'bots',
  'tasks',
  'groups',
  'skills',
  'routines',
  'browser',
  'device',
  'integrations',
  'tools',
];
const sectionIcons = {
  bots: BotIcon,
  browser: GlobeIcon,
  device: MonitorIcon,
  groups: UsersIcon,
  integrations: CableIcon,
  routines: CalendarClockIcon,
  skills: BookOpenIcon,
  tasks: ListTodoIcon,
  tools: PanelsTopLeftIcon,
} satisfies Record<Section, typeof BotIcon>;

function Workspace({ defaultModel, scope }: { defaultModel: string; scope: PanabotScope }) {
  const { t } = useTranslation('panabot');
  const [section, setSection] = useState<Section>('bots');
  const botSession = useBotSession();
  const { attachFile, busy, error, openArtifact, refresh, send, snapshot } =
    useLocalWorkspace(scope);

  return (
    <Flexbox gap={16}>
      {error && (
        <div className={styles.row} role="alert">
          <Text type="danger">{t(error)}</Text>
          <Button size="small" onClick={() => void refresh()}>
            {t('refresh')}
          </Button>
        </div>
      )}
      {!snapshot && !error && <Text role="status">{t('loading')}</Text>}
      {snapshot && (
        <div className={styles.workspaceLayout}>
          <nav aria-label={t('title')} className={styles.workspaceRail}>
            <Tabs
              activeKey={section}
              classNames={{ list: styles.navigationItems, tab: styles.navigationItem }}
              orientation="vertical"
              size="small"
              items={sections.map((key) => ({
                icon: <Icon icon={sectionIcons[key]} size={16} />,
                key,
                label: t(`tabs.${key}`),
              }))}
              onChange={(key) => {
                const next = sections.find((s) => s === key);
                if (next) setSection(next);
              }}
            />
          </nav>
          <div className={styles.workspaceContent}>
            {section === 'bots' && (
              <BotWorkspace
                attachFile={attachFile}
                botSession={botSession}
                busy={busy}
                defaultModel={defaultModel}
                openArtifact={openArtifact}
                scope={scope}
                send={send}
                snapshot={snapshot}
              />
            )}
            {section === 'browser' && (
              <BrowserPanel busy={busy} scope={scope} send={send} snapshot={snapshot} />
            )}
            {section === 'device' && (
              <DevicePanel refresh={refresh} scope={scope} snapshot={snapshot} />
            )}
            {section === 'integrations' && <IntegrationsPanel scope={scope} />}
            {section === 'tools' && (
              <WorkspaceToolsPanel scope={scope} send={send} snapshot={snapshot} />
            )}
            {section === 'tasks' && (
              <MissionQueue
                snapshot={snapshot}
                open={(run) => {
                  const bot = snapshot.bots.find(({ id }) => id === run.botId);
                  if (!bot) return;
                  botSession.setArchived(bot.archived);
                  botSession.setSelectedId(bot.id);
                  botSession.selectThread(bot.id, run.threadId ?? null);
                  botSession.setTargetRun(run.id);
                  setSection('bots');
                }}
              />
            )}
            {(section === 'groups' || section === 'skills' || section === 'routines') && (
              <Library
                busy={busy}
                key={section}
                kind={section}
                scope={scope}
                send={send}
                snapshot={snapshot}
              />
            )}
          </div>
        </div>
      )}
    </Flexbox>
  );
}

function scopeOptionValue(organizationId: string | null) {
  return organizationId === null ? 'personal' : `organization/${organizationId}`;
}

function DeviceSession() {
  const { t } = useTranslation('panabot');
  const [boot, setBoot] = useState<PanabotBootstrap>();
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const consentPending = useRef(false);
  const live = useRef(false);

  const reload = useCallback(async () => {
    const generation = ++request.current;
    try {
      const next = await getPanabotBridge().bootstrap();
      if (!live.current || generation !== request.current) return;
      setError(false);
      setBoot(next);
    } catch {
      if (live.current && generation === request.current) {
        setBoot(undefined);
        setError(true);
      }
    }
  }, []);

  useEffect(() => {
    live.current = true;
    void reload();
    const onFocus = () => void reload();
    window.addEventListener('focus', onFocus);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, 30_000);
    return () => {
      live.current = false;
      request.current += 1;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [reload]);

  const consent = async (enabled: boolean) => {
    if (consentPending.current) return;
    consentPending.current = true;
    setBusy(true);
    try {
      await getPanabotBridge().setConsent({ enabled });
      if (live.current) await reload();
    } catch {
      if (live.current) setError(true);
    } finally {
      consentPending.current = false;
      if (live.current) setBusy(false);
    }
  };

  const ownerKey = boot?.ownerKey;
  const allowed = boot?.scopes.some((s) => s.organizationId === organizationId);
  const scope = useMemo(
    () => (ownerKey && allowed ? { organizationId, ownerKey } : null),
    [organizationId, ownerKey, allowed],
  );

  return (
    <Flexbox className={styles.body} gap={24}>
      <header className={styles.row}>
        <Icon icon={BotIcon} size={28} />
        <h1 className={styles.heading}>{t('title')}</h1>
      </header>
      {error && (
        <div className={styles.row} role="alert">
          <Text type="danger">{t('error.device')}</Text>
          <Button disabled={busy} size="small" onClick={() => void reload()}>
            {t('retry')}
          </Button>
        </div>
      )}
      {!boot && !error && <Text role="status">{t('loading')}</Text>}
      {boot && !ownerKey && (
        <div className={styles.row}>
          <Text role="status">{t('signIn')}</Text>
          {boot.consent && (
            <Button disabled={busy} onClick={() => void consent(false)}>
              {t('consent.revoke')}
            </Button>
          )}
        </div>
      )}
      {boot && ownerKey && !boot.consent && (
        <section className={styles.panel}>
          <Flexbox align="flex-start" gap={12}>
            <h2 className={styles.subtitle}>{t('consent.title')}</h2>
            <p className={styles.prompt}>{t('consent.description')}</p>
            <Button disabled={busy} type="primary" onClick={() => void consent(true)}>
              {t('consent.allow')}
            </Button>
          </Flexbox>
        </section>
      )}
      {boot?.consent && ownerKey && (
        <>
          {boot.membershipUnavailable && (
            <div className={styles.row} role="status">
              <Text type="secondary">{t('reason.membership')}</Text>
              <Button size="small" onClick={() => void reload()}>
                {t('refresh')}
              </Button>
            </div>
          )}
          <div className={styles.row}>
            <label className={styles.field}>
              {t('scope.label')}
              <Select
                placeholder={t('scope.none')}
                value={allowed ? scopeOptionValue(organizationId) : undefined}
                options={boot.scopes.map((s) => ({
                  label: s.organizationId === null ? t('scope.personal') : s.label,
                  value: scopeOptionValue(s.organizationId),
                }))}
                onChange={(v) => {
                  const candidate = boot.scopes.find(
                    (s) => scopeOptionValue(s.organizationId) === v,
                  );
                  if (candidate) setOrganizationId(candidate.organizationId);
                }}
              />
            </label>
            <Button disabled={busy} size="small" type="text" onClick={() => void consent(false)}>
              {t('consent.revoke')}
            </Button>
          </div>
          {scope ? (
            <Workspace defaultModel={boot.defaultModel} key={JSON.stringify(scope)} scope={scope} />
          ) : (
            <Text role="status">{t('scope.none')}</Text>
          )}
        </>
      )}
    </Flexbox>
  );
}

export default function PanaBot() {
  const identity = useUserStore((s) => (s.isSignedIn ? (s.user?.id ?? 'signed-in') : 'signed-out'));
  return (
    <main className={styles.shell}>
      <DeviceSession key={identity} />
    </main>
  );
}
