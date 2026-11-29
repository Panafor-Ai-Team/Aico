'use client';

import { Flexbox, Icon, Text } from '@lobehub/ui';
import { Button, Select } from '@lobehub/ui/base-ui';
import { BotIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useUserStore } from '@/store/user';

import { getPanabotBridge, type PanabotBootstrap } from './bridge';
import Workspace from './embedded/Workspace';
import { styles } from './styles';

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
    <Flexbox className={styles.body} gap={8}>
      <header className={boot?.consent && ownerKey && scope ? styles.workspaceHeading : styles.row}>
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
            <label className={styles.workspaceSelector}>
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
            <Workspace
              defaultModel={boot.defaultModel}
              key={JSON.stringify(scope)}
              scope={scope}
              workspace={
                organizationId === null
                  ? t('scope.personal')
                  : (boot.scopes.find((item) => item.organizationId === organizationId)?.label ??
                    '')
              }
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
