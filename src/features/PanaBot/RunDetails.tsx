import { Flexbox, Text } from '@lobehub/ui';
import { Button, TextArea } from '@lobehub/ui/base-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { PanabotRun } from './bridge';
import { styles } from './styles';
import type { SendCommand } from './useLocalWorkspace';

const problems = {
  PANABOT_ACCOUNT_CHANGED: 'reason.identity',
  PANABOT_BILLING: 'reason.billing',
  PANABOT_CONSENT_REQUIRED: 'reason.consent',
  PANABOT_DEVICE_LOCKED: 'reason.device',
  PANABOT_FILE_CHANGED: 'reason.file',
  PANABOT_FILE_FORMAT: 'reason.file',
  PANABOT_FILE_MISSING: 'reason.file',
  PANABOT_KEYCHAIN_UNAVAILABLE: 'reason.vault',
  PANABOT_MODEL_DENIED: 'reason.model',
  PANABOT_PREVIOUS_STEP_STOPPED: 'reason.previous',
  PANABOT_QUIT: 'reason.interrupted',
  PANABOT_RATE_LIMIT: 'reason.rate',
  PANABOT_REQUEST_UNCERTAIN: 'reason.uncertain',
  PANABOT_RUN_INTERRUPTED: 'reason.interrupted',
  PANABOT_SCOPE_DENIED: 'reason.identity',
  PANABOT_SIGN_IN: 'reason.identity',
  PANABOT_TOOL_INPUT: 'reason.tool',
  PANABOT_TOOL_LIMIT: 'reason.tool',
  PANABOT_UNAVAILABLE: 'reason.network',
  PANABOT_VAULT_UNREADABLE: 'reason.vault',
  interrupted: 'reason.interrupted',
} as const;

export function RunDetails({
  busy,
  run,
  send,
}: {
  busy: boolean;
  run: PanabotRun;
  send: SendCommand;
}) {
  const { t, i18n } = useTranslation('panabot');
  const [answer, setAnswer] = useState('');
  return (
    <Flexbox gap={8}>
      {Boolean(run.requests?.length) && (
        <details>
          <summary>{t('usage.requests', { count: run.requests!.length })}</summary>
          <ol>
            {run.requests?.map((receipt) => (
              <li key={receipt.id}>
                {new Date(receipt.dispatchedAt).toLocaleTimeString(i18n.language)} · {receipt.model}{' '}
                · {t(`usage.${receipt.status}`)}
                {receipt.totalTokens !== undefined &&
                  ' · ' +
                    t('usage.tokens', { value: receipt.totalTokens.toLocaleString(i18n.language) })}
              </li>
            ))}
          </ol>
        </details>
      )}
      {run.reason && (
        <Text type="secondary">
          {t(problems[run.reason as keyof typeof problems] ?? 'reason.interrupted')}
        </Text>
      )}
      {run.questions?.map((item, index) => (
        <div className={styles.panel} key={index}>
          <p className={styles.prompt} dir="auto">
            {item.prompt}
          </p>
          {item.answer !== null && (
            <p className={styles.prompt} dir="auto">
              {item.answer}
            </p>
          )}
        </div>
      ))}
      {run.status === 'waiting_user' && run.questions?.at(-1)?.answer === null && (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy || !answer.trim()) return;
            if (await send({ answer, id: run.id, type: 'answerRun' })) setAnswer('');
          }}
        >
          <label className={styles.field}>
            {t('question.answer')}
            <TextArea required value={answer} onChange={(e) => setAnswer(e.target.value)} />
          </label>
          <Button disabled={busy || !answer.trim()} htmlType="submit" type="primary">
            {t('question.continue')}
          </Button>
        </form>
      )}
    </Flexbox>
  );
}
