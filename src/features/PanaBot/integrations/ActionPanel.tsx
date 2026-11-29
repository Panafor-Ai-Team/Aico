import { Flexbox, Text } from '@lobehub/ui';
import { Button, Input, Select, TextArea } from '@lobehub/ui/base-ui';
import { useTranslation } from 'react-i18next';

import type { ActionReceipt } from '../../../../apps/desktop/src/common/panabot/integrations';
import { styles } from '../styles';
import { type ComposerProps, useActionComposer } from './useActionComposer';

const reasons = {
  PANABOT_ACTION_CANCELLED: 'integrations.actionCancelled',
  PANABOT_ACTION_CONFLICT: 'integrations.changed',
  PANABOT_ACTION_CREDENTIAL: 'integrations.actionCredential',
  PANABOT_ACTION_INVALID: 'integrations.actionInvalid',
  PANABOT_ACTION_UNCERTAIN: 'integrations.actionUncertain',
  PANABOT_PROVIDER_AUTH: 'integrations.authError',
  PANABOT_PROVIDER_CONFLICT: 'integrations.actionConflict',
  PANABOT_PROVIDER_LIMIT: 'integrations.limitError',
  PANABOT_PROVIDER_OFFLINE: 'integrations.offline',
  PANABOT_PROVIDER_REJECTED: 'integrations.actionRejected',
  PANABOT_TARGET_EXPIRED: 'integrations.targetExpired',
} as const;

export function ActionHistory({ receipts }: { receipts: ActionReceipt[] }) {
  const { t } = useTranslation('panabot');
  if (!receipts.length) return null;
  return (
    <section aria-live="polite" className={styles.panel}>
      <h2 className={styles.subtitle}>{t('integrations.history')}</h2>
      <ul>
        {receipts.map((receipt) => (
          <li key={receipt.id}>
            <strong>{receipt.target}</strong> · {t(`integrations.status.${receipt.status}`)} ·{' '}
            <time dateTime={new Date(receipt.createdAt).toISOString()}>
              {new Date(receipt.createdAt).toLocaleString()}
            </time>
            {receipt.reason && (
              <div>
                {t(reasons[receipt.reason as keyof typeof reasons] ?? 'integrations.responseError')}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function ActionPanel(props: ComposerProps) {
  const { t } = useTranslation('panabot');
  const { provider } = props;
  const {
    body,
    chosen,
    collection,
    collections,
    edit,
    error,
    listed,
    listTargets,
    preview,
    review,
    sending,
    setBody,
    setTarget,
    setTitle,
    stop,
    submit,
    target,
    targets,
    title,
    working,
  } = useActionComposer(props);
  return (
    <Flexbox gap={8}>
      <h3 className={styles.subtitle}>
        {t(provider === 'github' ? 'integrations.createIssue' : 'integrations.sendMessage')}
      </h3>
      {provider === 'telegram' && <Text type="secondary">{t('integrations.telegramTargets')}</Text>}
      {error && (
        <Text role="alert" type="danger">
          {t(reasons[error as keyof typeof reasons] ?? 'integrations.error')}
        </Text>
      )}
      <Button disabled={working || Boolean(preview)} onClick={() => void listTargets()}>
        {t('integrations.findTargets')}
      </Button>
      {collections.length > 0 && (
        <label className={styles.field}>
          {t('integrations.server')}
          <Select
            disabled={working || Boolean(preview)}
            options={collections.map((item) => ({ label: item.label, value: item.id }))}
            value={collection || undefined}
            onChange={(id) => void listTargets(String(id))}
          />
        </label>
      )}
      {listed && !targets.length && (!collections.length || collection) && (
        <Text>{t('integrations.noTargets')}</Text>
      )}
      {targets.length > 0 && (
        <label className={styles.field}>
          {t('integrations.recipient')}
          <Select
            disabled={working || Boolean(preview)}
            value={target || undefined}
            options={targets.map((item) => ({
              label: item.label + ' · ' + item.id,
              value: item.id,
            }))}
            onChange={(id) => setTarget(String(id))}
          />
        </label>
      )}
      {chosen && !preview && (
        <form
          className={styles.section}
          onSubmit={(e) => {
            e.preventDefault();
            review();
          }}
        >
          {provider === 'github' && (
            <label className={styles.field}>
              {t('integrations.issueTitle')}
              <Input
                required
                maxLength={180}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
          )}
          <label className={styles.field}>
            {t('integrations.messageBody')}
            <TextArea
              required
              maxLength={provider === 'discord' ? 2000 : 4000}
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>
          <Button
            disabled={!body.trim() || (provider === 'github' && !title.trim())}
            htmlType="submit"
          >
            {t('integrations.preview')}
          </Button>
        </form>
      )}
      {chosen && preview && (
        <div className={styles.section}>
          <strong>
            {t('integrations.toTarget', { target: chosen.label + ' · ' + chosen.id })}
          </strong>
          {preview.title && <div>{preview.title}</div>}
          <div style={{ whiteSpace: 'pre-wrap' }}>{preview.body}</div>
          <div className={styles.row}>
            <Button disabled={working} onClick={edit}>
              {t('integrations.editMessage')}
            </Button>
            <Button disabled={working} onClick={() => void submit()}>
              {t(provider === 'github' ? 'integrations.createIssue' : 'integrations.sendMessage')}
            </Button>
            {sending && (
              <Button onClick={() => void stop()}>{t('integrations.stopWaiting')}</Button>
            )}
          </div>
        </div>
      )}
    </Flexbox>
  );
}
