import { Flexbox, Text } from '@lobehub/ui';
import { Button, TextArea } from '@lobehub/ui/base-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useElectronStore } from '@/store/electron';

import type { PanabotRun, PanabotScope } from './bridge';
import { runReasonKeys } from './runReasons';
import { styles } from './styles';
import type { SendCommand } from './useLocalWorkspace';

export function RunDetails({
  busy,
  run,
  scope,
  send,
}: {
  busy: boolean;
  run: PanabotRun;
  scope: PanabotScope;
  send: SendCommand;
}) {
  const { t, i18n } = useTranslation('panabot');
  const [answer, setAnswer] = useState('');
  const reasons = runReasonKeys(scope.organizationId !== null);
  const reason = reasons[run.reason as keyof typeof reasons] ?? 'reason.interrupted';
  const billing = reason.startsWith('reason.billing');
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
      {billing ? (
        <div className={styles.row}>
          <Text role="status" type="danger">
            {t(reason)}
          </Text>
          {!scope.organizationId && (
            <Button
              size="small"
              onClick={() =>
                useElectronStore
                  .getState()
                  .addTab('/me/settings/credits', { title: t('billing.wallet') })
              }
            >
              {t('billing.openWallet')}
            </Button>
          )}
        </div>
      ) : (
        run.reason && (
          <Text type="secondary">
            {t(reason)}
            {run.errorDetail ? ` (${run.errorDetail})` : ''}
          </Text>
        )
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
