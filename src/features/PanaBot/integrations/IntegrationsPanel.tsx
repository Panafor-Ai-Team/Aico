import { Flexbox, Text } from '@lobehub/ui';
import { Button, Input, Select } from '@lobehub/ui/base-ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ensureElectronIpc } from '@/utils/electron/ipc';

import {
  type ActiveConnector,
  type CatalogApp,
  type ConnectorId,
  type IntegrationsState,
  type PanabotIntegrationsBridge,
} from '../../../../apps/desktop/src/common/panabot/integrations';
import type { PanabotScope } from '../bridge';
import { styles } from '../styles';
import ActionPanel, { ActionHistory } from './ActionPanel';

const bridge = (): PanabotIntegrationsBridge => ensureElectronIpc().panabotIntegrations;
const labels = {
  PANABOT_CATALOG_UNAVAILABLE: 'integrations.unavailable',
  PANABOT_CONNECTION_CHANGED: 'integrations.changed',
  PANABOT_CREDENTIAL_FILE: 'integrations.fileError',
  PANABOT_CREDENTIAL_NAME: 'integrations.nameError',
  PANABOT_CREDENTIAL_NOT_FOUND: 'integrations.changed',
  PANABOT_KEYCHAIN_UNAVAILABLE: 'integrations.insecureStorage',
  PANABOT_PROVIDER_AUTH: 'integrations.authError',
  PANABOT_PROVIDER_INSTALL: 'integrations.installCli',
  PANABOT_PROVIDER_LIMIT: 'integrations.limitError',
  PANABOT_PROVIDER_OFFLINE: 'integrations.offline',
  PANABOT_PROVIDER_RESPONSE: 'integrations.responseError',
  PANABOT_VAULT_UNREADABLE: 'integrations.vaultError',
} as const;

function WorkspacePanel({ scope }: { scope: PanabotScope }) {
  const { t } = useTranslation('panabot');
  const [state, setState] = useState<IntegrationsState>();
  const [name, setName] = useState('');
  const [search, setSearch] = useState('');
  const [availability, setAvailability] = useState('all');
  const [count, setCount] = useState(20);
  const [provider, setProvider] = useState<ConnectorId>('github');
  const [alias, setAlias] = useState('');
  const [catalog, setCatalog] = useState<CatalogApp>();
  const [fields, setFields] = useState<string[]>([]);
  const [forget, setForget] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<{ items: string[]; name: string }>();
  const live = useRef(false);
  const vaultRef = useRef<HTMLDetailsElement>(null);
  const pending = useRef(false);
  const ownerKey = scope.ownerKey;
  const organizationId = scope.organizationId;
  const current = useMemo(() => ({ organizationId, ownerKey }), [organizationId, ownerKey]);
  const refresh = useCallback(async () => {
    const next = await bridge().state({ scope: current });
    if (live.current) {
      setState(next);
      setAlias((value) => (next.credentials.includes(value) ? value : ''));
    }
  }, [current]);

  const perform = useCallback(async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : '';
      if (live.current) setError(Object.hasOwn(labels, code) ? code : 'PANABOT_LOCAL_ERROR');
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    live.current = true;
    void perform(refresh);
    return () => {
      live.current = false;
    };
  }, [perform, refresh]);

  const found = useMemo(
    () =>
      (state?.apps ?? []).filter((entry) => {
        const term = search.trim().toLowerCase();
        if (availability === 'discovery' && !entry.discoverable) return false;
        if (availability === 'listing' && entry.discoverable) return false;
        return (
          entry.name.toLowerCase().includes(term) ||
          entry.category.includes(term) ||
          entry.id.includes(term)
        );
      }),
    [state, search, availability],
  );

  const connection = state?.connections.find((item) => item.provider === provider);
  const query = (title: string, request: () => Promise<string[]>) =>
    perform(async () => {
      setResults(undefined);
      const items = await request();
      if (live.current) setResults({ items, name: title });
    });

  return (
    <Flexbox aria-busy={busy} gap={16}>
      {error && (
        <Text role="alert" type="danger">
          {t(labels[error as keyof typeof labels] ?? 'integrations.error')}
        </Text>
      )}
      {!state && (
        <Button disabled={busy} onClick={() => void perform(refresh)}>
          {t(busy ? 'integrations.loading' : 'integrations.retry')}
        </Button>
      )}
      {state && (
        <>
          <section className={styles.panel}>
            <Flexbox gap={12}>
              <h2 className={styles.subtitle}>{t('integrations.title')}</h2>
              <label className={styles.field}>
                {t('integrations.application')}
                <Select
                  disabled={busy}
                  value={provider}
                  options={Object.entries(state.providers).map(([value, label]) => ({
                    label,
                    value,
                  }))}
                  onChange={(value) => {
                    setProvider(value as ConnectorId);
                    setAlias('');
                    setForget(false);
                    setCleared(false);
                    setResults(undefined);
                    setError('');
                  }}
                />
              </label>
              {!connection && (
                <Text type="secondary">{t(`integrations.provider.${provider}` as const)}</Text>
              )}
              {provider === 'whatsapp' && (
                <>
                  <div className={styles.row}>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          setForget(false);
                          setCleared(false);
                          await bridge().openWhatsApp({ scope: current });
                        })
                      }
                    >
                      {t('integrations.whatsappOpen')}
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() => {
                        setForget(true);
                        setCleared(false);
                      }}
                    >
                      {t('integrations.whatsappForget')}
                    </Button>
                  </div>
                  {forget && (
                    <div className={styles.section} role="group">
                      <Text>{t('integrations.whatsappConfirmHint')}</Text>
                      <div className={styles.row}>
                        <Button disabled={busy} onClick={() => setForget(false)}>
                          {t('integrations.cancel')}
                        </Button>
                        <Button
                          disabled={busy}
                          onClick={() =>
                            void perform(async () => {
                              await bridge().clearWhatsApp({ scope: current });
                              if (live.current) {
                                setForget(false);
                                setCleared(true);
                              }
                            })
                          }
                        >
                          {t('integrations.whatsappConfirm')}
                        </Button>
                      </div>
                    </div>
                  )}
                  {cleared && <Text role="status">{t('integrations.whatsappCleared')}</Text>}
                </>
              )}
              {provider !== 'whatsapp' && (
                <>
                  {!state.credentials.length && (
                    <Button
                      size="small"
                      onClick={() => {
                        const vault = vaultRef.current;
                        if (vault) {
                          vault.open = true;
                          vault.querySelector('input')?.focus();
                          vault.scrollIntoView({ block: 'nearest' });
                        }
                      }}
                    >
                      {t('integrations.vault')}
                    </Button>
                  )}
                  {connection && (
                    <Text>
                      {t('integrations.verified', {
                        account: connection.account,
                        credential: connection.credential,
                      })}
                    </Text>
                  )}
                  <div className={styles.row}>
                    <label className={styles.field}>
                      {t('integrations.credential')}
                      <Select
                        disabled={busy || !state.credentials.length}
                        options={state.credentials.map((value) => ({ label: value, value }))}
                        value={alias || undefined}
                        onChange={(value) => setAlias(String(value ?? ''))}
                      />
                    </label>
                    <Button
                      disabled={busy || !state.secureStorage || !alias}
                      onClick={() =>
                        void perform(async () => {
                          await bridge().connect({
                            credential: alias,
                            provider: provider as ActiveConnector,
                            scope: current,
                          });
                          setResults(undefined);
                          await refresh();
                        })
                      }
                    >
                      {t('integrations.verify')}
                    </Button>
                    {connection && (
                      <>
                        <Button
                          disabled={busy}
                          onClick={() =>
                            void query(state.providers[provider], () =>
                              bridge().listItems({ provider: connection.provider, scope: current }),
                            )
                          }
                        >
                          {t('integrations.list')}
                        </Button>
                        <Button
                          disabled={busy}
                          onClick={() =>
                            void perform(async () => {
                              await bridge().disconnect({
                                provider: connection.provider,
                                scope: current,
                              });
                              setResults(undefined);
                              await refresh();
                            })
                          }
                        >
                          {t('integrations.disconnect')}
                        </Button>
                      </>
                    )}
                  </div>
                </>
              )}
              {connection &&
                (provider === 'github' ||
                  provider === 'slack' ||
                  provider === 'discord' ||
                  provider === 'telegram') && (
                  <ActionPanel
                    api={bridge()}
                    key={JSON.stringify([provider, connection.verifiedAt])}
                    provider={provider}
                    refresh={refresh}
                    scope={current}
                  />
                )}
            </Flexbox>
          </section>
          <details className={styles.panel} ref={vaultRef}>
            <summary>{t('integrations.vault')}</summary>
            <Flexbox gap={12}>
              <Text type="secondary">
                {t(state.secureStorage ? 'integrations.vaultHint' : 'integrations.insecureStorage')}
              </Text>
              <form
                className={styles.row}
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!name.trim()) return;
                  void perform(async () => {
                    if (await bridge().importCredential({ name: name.trim(), scope: current })) {
                      await refresh();
                      if (live.current) setName('');
                    }
                  });
                }}
              >
                <label className={styles.field}>
                  {t('integrations.secretName')}
                  <Input
                    required
                    disabled={!state.secureStorage || busy}
                    maxLength={80}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <Button disabled={!state.secureStorage || !name.trim() || busy} htmlType="submit">
                  {t('integrations.import')}
                </Button>
              </form>
              {state.credentials.map((credential) => (
                <div className={styles.row} key={credential}>
                  <span>{credential}</span>
                  <Button
                    aria-label={t('integrations.removeName', { name: credential })}
                    disabled={busy}
                    size="small"
                    onClick={() =>
                      void perform(async () => {
                        await bridge().removeCredential({ name: credential, scope: current });
                        setResults(undefined);
                        await refresh();
                      })
                    }
                  >
                    {t('integrations.remove')}
                  </Button>
                </div>
              ))}
            </Flexbox>
          </details>
          <ActionHistory receipts={state.receipts} />
          {results && (
            <section aria-live="polite" className={styles.panel}>
              <h2 className={styles.subtitle}>{results.name}</h2>
              {results.items.length ? (
                <ul>
                  {results.items.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              ) : (
                <Text type="secondary">{t('integrations.empty')}</Text>
              )}
            </section>
          )}
          <section className={styles.panel}>
            <Flexbox gap={12}>
              <h2 className={styles.subtitle}>{t('integrations.catalog')}</h2>
              <Text type="secondary">{t('integrations.catalogHint')}</Text>
              <label className={styles.field}>
                {t('integrations.search')}
                <Input
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setCount(20);
                    setCatalog(undefined);
                    setFields([]);
                  }}
                />
              </label>
              <label className={styles.field}>
                {t('integrations.availability')}
                <Select
                  value={availability}
                  options={[
                    { label: t('integrations.allApps'), value: 'all' },
                    { label: t('integrations.discoverableApps'), value: 'discovery' },
                    { label: t('integrations.catalogOnly'), value: 'listing' },
                  ]}
                  onChange={(value) => {
                    setAvailability(String(value ?? 'all'));
                    setCount(20);
                    setCatalog(undefined);
                    setResults(undefined);
                  }}
                />
              </label>
              {!found.length && <Text>{t('integrations.empty')}</Text>}
              <div className={styles.catalogGrid}>
                {found.slice(0, count).map((entry) => (
                  <article aria-label={entry.name} className={styles.catalogCard} key={entry.id}>
                    <div className={styles.row}>
                      <h3 className={styles.subtitle}>{entry.name}</h3>
                      <Text type="secondary">
                        {t(entry.transport === 'http' ? 'integrations.http' : 'integrations.stdio')}
                      </Text>
                      {entry.discoverable ? (
                        <Button
                          aria-expanded={catalog?.id === entry.id}
                          disabled={busy}
                          size="small"
                          onClick={() => {
                            setCatalog(catalog?.id === entry.id ? undefined : entry);
                            setFields(Array.from({ length: entry.fields.length }, () => ''));
                            setResults(undefined);
                          }}
                        >
                          {t('integrations.configureDiscovery')}
                        </Button>
                      ) : (
                        <Text type="secondary">{t('integrations.catalogOnly')}</Text>
                      )}
                    </div>
                    {catalog?.id === entry.id && (
                      <div className={styles.section}>
                        <Text>{t('integrations.destination', { host: entry.destination })}</Text>
                        {entry.fields.length > 0 && (
                          <Text type="secondary">{t('integrations.resourceCredential')}</Text>
                        )}
                        {entry.fields.map((field, index) => (
                          <label className={styles.field} key={field}>
                            {t('integrations.catalogField', { field })}
                            <Select
                              disabled={busy || !state.secureStorage || !state.credentials.length}
                              options={state.credentials.map((value) => ({ label: value, value }))}
                              value={fields[index] || undefined}
                              onChange={(value) =>
                                setFields((previous) =>
                                  previous.map((currentValue, fieldIndex) =>
                                    fieldIndex === index ? String(value ?? '') : currentValue,
                                  ),
                                )
                              }
                            />
                          </label>
                        ))}
                        <Button
                          disabled={
                            busy ||
                            fields.some((value) => !value || !state.credentials.includes(value))
                          }
                          onClick={() =>
                            void query(entry.name, () =>
                              bridge().catalogTools({
                                credentials: fields,
                                id: entry.id,
                                scope: current,
                              }),
                            )
                          }
                        >
                          {t('integrations.discover')}
                        </Button>
                        {entry.id === 'svelte' && (
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void query(entry.name, () =>
                                bridge().catalogRead({ id: 'svelte', scope: current }),
                              )
                            }
                          >
                            {t('integrations.svelteDocs')}
                          </Button>
                        )}
                      </div>
                    )}
                  </article>
                ))}
              </div>
              {count < found.length && (
                <Button onClick={() => setCount((value) => value + 20)}>
                  {t('integrations.more')}
                </Button>
              )}
            </Flexbox>
          </section>
        </>
      )}
    </Flexbox>
  );
}

export default function IntegrationsPanel({ scope }: { scope: PanabotScope }) {
  return (
    <WorkspacePanel key={JSON.stringify([scope.ownerKey, scope.organizationId])} scope={scope} />
  );
}
