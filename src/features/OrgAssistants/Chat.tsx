import { Button, Flexbox, Text, TextArea } from '@lobehub/ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SkeletonBar } from '@/components/Skeleton';
import { Failure } from '@/features/OrgWorkspace/Controls';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';

import type { Assigned } from './types';

export function Chat({
  assistant,
  afterSend,
}: {
  assistant?: Assigned;
  afterSend?: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation('orgAssistants');
  const actor = useUserStore(userProfileSelectors.userId);
  const [offset, setOffset] = useState(0);
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState(false);
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const history = useClientDataSWR(
    actor ? ['org-chat', actor, assistant?.id, offset] : null,
    () =>
      lambdaClient.organization.myAssistantHistory.query({ assistantId: assistant?.id, offset }),
    { keepPreviousData: false, focusThrottleInterval: 0, shouldRetryOnError: false },
  );
  const send = async () => {
    if (!assistant || !prompt.trim() || lock.current) return;
    lock.current = true;
    setSending(true);
    setError(false);
    try {
      await lambdaClient.organization.runOrgAssistant.mutate({
        orgId: assistant.orgId,
        id: assistant.id,
        version: assistant.version,
        billingSource: 'organization',
        requestId: crypto.randomUUID(),
        prompt,
      });
      setPrompt('');
    } catch {
      setError(true);
    } finally {
      await Promise.allSettled([history.mutate(), afterSend?.()]);
      setSending(false);
      lock.current = false;
    }
  };
  if (!actor) return null;
  if (history.error) return <Failure retry={history.mutate} />;
  if (!history.data) return <SkeletonBar height={64} width={240} />;
  return (
    <Flexbox gap={12}>
      <Flexbox
        aria-live="polite"
        gap={16}
        style={{
          maxHeight: '46vh',
          overflow: 'auto',
          overflowWrap: 'anywhere',
          whiteSpace: 'pre-wrap',
        }}
      >
        {history.data.map((turn) => (
          <Flexbox gap={4} key={turn.id}>
            <Text type="secondary">
              {turn.name} · {new Date(turn.createdAt).toLocaleString(i18n.language)}
            </Text>
            <Text strong dir="auto">
              {turn.prompt}
            </Text>
            <Text dir="auto">{turn.reply}</Text>
          </Flexbox>
        ))}
      </Flexbox>
      {(offset > 0 || history.data.length === 20) && (
        <Flexbox horizontal gap={8} wrap="wrap">
          {offset > 0 && <Button onClick={() => setOffset(offset - 20)}>{t('newer')}</Button>}
          {history.data.length === 20 && (
            <Button onClick={() => setOffset(offset + 20)}>{t('older')}</Button>
          )}
        </Flexbox>
      )}
      {assistant && !offset && (
        <>
          <Text type="secondary">{t('billing', { model: assistant.model })}</Text>
          <TextArea
            aria-label={t('prompt')}
            dir="auto"
            disabled={sending}
            maxLength={4000}
            placeholder={t('prompt')}
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          {error && (
            <Text role="alert" type="danger">
              {t('unfunded')}
            </Text>
          )}
          <Flexbox align="start">
            <Button
              disabled={sending || !prompt.trim()}
              loading={sending}
              type="primary"
              onClick={send}
            >
              {t('send')}
            </Button>
          </Flexbox>
        </>
      )}
    </Flexbox>
  );
}
