import { Flexbox, Text } from '@lobehub/ui';
import { Button, Input, Select, TextArea } from '@lobehub/ui/base-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { PanabotAttachment, PanabotScope, PanabotSnapshot } from '../bridge';
import { styles } from '../styles';
import type { SendCommand } from '../useLocalWorkspace';
import { useBotBrowser } from './useBotBrowser';
import { useGuestViewport } from './useGuestViewport';

interface Props {
  busy: boolean;
  initialAddress?: string;
  scope: PanabotScope;
  send: SendCommand;
  snapshot: PanabotSnapshot;
}

export function BotBrowser({
  botId,
  busy,
  initialAddress,
  onAttach,
  scope,
  send,
}: Omit<Props, 'snapshot'> & {
  botId: string;
  onAttach?: (file: PanabotAttachment) => void;
}) {
  const { t } = useTranslation('panabot');
  const {
    address,
    attachExcerpt,
    close,
    error,
    excerpt,
    handle,
    open,
    pending,
    preview,
    prompt,
    sent,
    setAddress,
    setPrompt,
    state,
    submit,
    toggleControl,
  } = useBotBrowser(scope, botId, send, initialAddress);
  const slot = useGuestViewport(handle);

  return (
    <Flexbox gap={12}>
      <form
        className={styles.row}
        onSubmit={(e) => {
          e.preventDefault();
          void open();
        }}
      >
        <label className={styles.field}>
          {t('browser.address')}
          <Input
            required
            dir="ltr"
            maxLength={4096}
            type="url"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </label>
        <Button disabled={pending || !address.trim()} htmlType="submit" type="primary">
          {t('browser.open')}
        </Button>
      </form>
      {error && (
        <Text role="alert" type="danger">
          {t(error)}
        </Text>
      )}
      {state && handle && (
        <>
          <div className={styles.row}>
            <Text role="status">
              {state.failed
                ? t('browser.failed')
                : state.loading
                  ? t('browser.loading')
                  : state.origin}
            </Text>
            <strong>{t(state.owner === 'human' ? 'browser.human' : 'browser.assistant')}</strong>
            <Button disabled={pending} onClick={() => void toggleControl()}>
              {t(state.owner === 'human' ? 'browser.release' : 'browser.takeOver')}
            </Button>
            <Button disabled={pending} onClick={() => void close()}>
              {t('browser.close')}
            </Button>
          </div>
          <Text type="secondary">
            {t(state.owner === 'human' ? 'browser.humanHelp' : 'browser.assistantHelp')}
          </Text>
          <div aria-label={t('browser.site')} className={styles.guest} ref={slot} role="region" />
          {state.owner === 'assistant' && (
            <Button
              disabled={pending || state.failed || state.loading}
              onClick={() => void preview()}
            >
              {t('browser.preview')}
            </Button>
          )}
          {excerpt && state.owner === 'assistant' && onAttach && (
            <Flexbox gap={6}>
              <strong>{t('browser.excerpt', { origin: excerpt.origin })}</strong>
              <blockquote className={styles.prompt} dir="auto">
                {excerpt.text}
              </blockquote>
              <Button disabled={busy || pending} onClick={() => void attachExcerpt(onAttach)}>
                {t('library.attach')}
              </Button>
            </Flexbox>
          )}
          {excerpt && state.owner === 'assistant' && !onAttach && (
            <form
              className={styles.panel}
              onSubmit={(e) => {
                e.preventDefault();
                if (!prompt.trim() || busy) return;
                void submit();
              }}
            >
              <Flexbox gap={8}>
                <strong>{t('browser.excerpt', { origin: excerpt.origin })}</strong>
                <blockquote className={styles.prompt} dir="auto">
                  {excerpt.text}
                </blockquote>
                <label className={styles.field}>
                  {t('run.prompt')}
                  <TextArea
                    required
                    maxLength={4000}
                    rows={2}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                  />
                </label>
                <Button disabled={!prompt.trim() || busy || pending} htmlType="submit">
                  {t('browser.submit')}
                </Button>
              </Flexbox>
            </form>
          )}
          {sent && <Text role="status">{t('browser.started')}</Text>}
        </>
      )}
    </Flexbox>
  );
}

export default function BrowserPanel({ busy, initialAddress, scope, send, snapshot }: Props) {
  const { t } = useTranslation('panabot');
  const [selected, setSelected] = useState('');
  const active = snapshot.bots.filter((bot) => !bot.archived);
  const bot = active.find((item) => item.id === selected) ?? active[0];
  return (
    <section className={styles.panel}>
      <Flexbox gap={12}>
        <h2 className={styles.subtitle}>{t('browser.title')}</h2>
        {bot ? (
          <>
            <label className={styles.field}>
              {t('bot.label')}
              <Select
                options={active.map((item) => ({ label: item.name, value: item.id }))}
                value={bot.id}
                onChange={(value) => setSelected(String(value))}
              />
            </label>
            <BotBrowser
              botId={bot.id}
              busy={busy}
              initialAddress={initialAddress}
              key={bot.id}
              scope={scope}
              send={send}
            />
          </>
        ) : (
          <Text type="secondary">{t('browser.noBot')}</Text>
        )}
      </Flexbox>
    </section>
  );
}
