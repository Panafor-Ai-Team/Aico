'use client';

import { Flexbox, Text } from '@lobehub/ui';
import { Button } from '@lobehub/ui/base-ui';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useUserStore } from '@/store/user';

import type { WorkspaceResume } from '../../../apps/desktop/panabot-openbot/contract';
import { getPanabotBridge, type PanabotBootstrap } from './bridge';
import { PanabotNavigationContext } from './desktopNavigation';
import Workspace from './embedded/Workspace';
import { styles } from './styles';

function DeviceSession() {
  const { i18n, t } = useTranslation('panabot');
  const isRtl = i18n.dir(i18n.language) === 'rtl';
  const { backToPanaChat, memory } = use(PanabotNavigationContext);
  const [boot, setBoot] = useState<PanabotBootstrap>();
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const [focusWallet, setFocusWallet] = useState(false);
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
      if (memory && next.ownerKey) {
        const preferred = memory.preferredWallets.get(next.ownerKey) ?? null;
        const allowed = next.scopes.some((item) => item.organizationId === preferred);
        if (next.consent && !next.membershipUnavailable && !allowed)
          memory.preferredWallets.delete(next.ownerKey);
        setOrganizationId(allowed || next.membershipUnavailable ? preferred : null);
      }
      setBoot(next);
    } catch {
      if (live.current && generation === request.current) {
        setBoot(undefined);
        setError(true);
      }
    }
  }, [memory]);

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

  const consent = async () => {
    if (consentPending.current) return;
    consentPending.current = true;
    setBusy(true);
    try {
      await getPanabotBridge().setConsent({ enabled: true });
      if (live.current) await reload();
    } catch {
      if (live.current) setError(true);
    } finally {
      consentPending.current = false;
      if (live.current) setBusy(false);
    }
  };

  const ownerKey = boot?.ownerKey;
  const wallet =
    boot?.scopes.find((item) => item.organizationId === organizationId) ??
    boot?.scopes.find((item) => item.organizationId === null);
  const activeOrganization = wallet?.organizationId;
  const scope = useMemo(
    () =>
      ownerKey && activeOrganization !== undefined
        ? { organizationId: activeOrganization, ownerKey }
        : null,
    [activeOrganization, ownerKey],
  );
  const scopeKey = JSON.stringify(scope);
  const workspaceOpen = Boolean(boot?.consent && scope);
  const title = wallet?.organizationId === null ? t('scope.personal') : (wallet?.label ?? '');
  const remember = (resume: WorkspaceResume) => memory?.workspaces.set(scopeKey, resume);

  return (
    <Flexbox className={styles.body}>
      {!workspaceOpen && (
        <header className={styles.toolbar}>
          <Button
            icon={isRtl ? ArrowRight : ArrowLeft}
            size="small"
            type="text"
            onClick={backToPanaChat}
          >
            {t('navigation.backToPanaChat')}
          </Button>
          <h1 className={styles.toolbarTitle}>{t('title')}</h1>
        </header>
      )}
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
        </div>
      )}
      {boot && ownerKey && !boot.consent && (
        <section className={styles.consentPanel}>
          <Flexbox align="flex-start" gap={12}>
            <h2 className={styles.subtitle}>{t('consent.title')}</h2>
            <p className={styles.prompt}>{t('consent.description')}</p>
            <p className={styles.consentHint}>{t('consent.duration')}</p>
            <Button disabled={busy} type="primary" onClick={() => void consent()}>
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
          {scope ? (
            <Workspace
              focusWallet={focusWallet}
              key={scopeKey}
              organizationSlug={wallet?.slug}
              resume={memory?.workspaces.get(scopeKey)}
              scope={scope}
              workspace={title}
              wallets={boot.scopes.map((item) => ({
                label: item.organizationId === null ? t('scope.personal') : item.label,
                organizationId: item.organizationId,
              }))}
              onRemember={remember}
              onSelectWallet={(next, resume) => {
                if (!boot.scopes.some((item) => item.organizationId === next))
                  throw new Error('PANABOT_SCOPE_DENIED');
                remember(resume);
                memory?.preferredWallets.set(ownerKey, next);
                setFocusWallet(true);
                setOrganizationId(next);
              }}
            />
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
