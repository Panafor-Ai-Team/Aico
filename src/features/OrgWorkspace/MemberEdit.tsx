import { Button, Flexbox, Input, Select, Text } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { lambdaClient } from '@/libs/trpc/client';

import { Action, AmountInput, Panel, PeriodInput } from './Controls';
import { canSelfApprove, formatCredit, localDate, parseAmount } from './policy';
import { orgStyles } from './styles';
import type { Member, Period, WorkspaceProps } from './types';
import { useOrgDisplayUnit } from './unit';

const api = lambdaClient.organization;
type Preview = Awaited<ReturnType<typeof api.previewWorkspaceEdit.mutate>>;

export const MemberEdit = ({
  data,
  orgId,
  refresh,
  selection,
  onApplied,
}: WorkspaceProps & { onApplied?: () => void; selection: Member[] }) => {
  const { unit } = useOrgDisplayUnit();
  const { t, i18n } = useTranslation('aico');
  const [teamId, setTeam] = useState<string>();
  const [move, setMove] = useState(false);
  const [period, setPeriod] = useState<Period>('monthly');
  const [raw, setRaw] = useState('');
  const [reason, setReason] = useState('');
  const [quote, setQuote] = useState<{ key: string; preview: Preview }>();
  const amount = parseAmount(raw, unit);
  const input = {
    orgId,
    memberIds: selection.map((member) => member.id),
    ...(move ? { teamId } : { amount, period }),
  };
  const key = JSON.stringify(input);
  const preview = quote?.key === key ? quote.preview : undefined;
  const self = !move && selection.some((member) => member.id === data.id);
  const team = data.teams.find((item) => item.id === teamId);
  const target = move
    ? team?.name
    : formatCredit(amount ?? 0, i18n.language, unit) + ' · ' + t(`org.period.${period}`);
  return (
    <Panel title={t('workspace.edit', { count: selection.length })}>
      <Text>{selection.map((member) => member.name).join(', ')}</Text>
      {preview ? (
        <div className={orgStyles.form}>
          <Text strong>
            {move ? t('org.assignTeam') : t('org.allocateSubmit')} · {target}
          </Text>
          {data.manager && preview.walletDelta !== null && (
            <Text>
              {t('workspace.delta')} · {formatCredit(preview.walletDelta, i18n.language, unit)}
            </Text>
          )}
          <Text>{t('invite.expires', { date: localDate(preview.expiresAt, i18n.language) })}</Text>
          {self && (
            <Input
              aria-label={t('workspace.selfReason')}
              maxLength={500}
              placeholder={t('workspace.selfReason')}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
          <Flexbox horizontal align="center" gap={12} wrap="wrap">
            <Action
              primary
              disabled={self && !reason.trim()}
              refresh={refresh}
              success={t('workspace.applied')}
              action={() =>
                api.applyWorkspaceEdit.mutate({
                  ...input,
                  preview: preview.preview,
                  confirmSelf: self,
                  reason: reason.trim() || undefined,
                })
              }
              confirmation={
                self
                  ? t('workspace.confirmSelf', { amount: target })
                  : t('workspace.applyHint', { count: preview.count, target })
              }
              onSaved={() => {
                setQuote(undefined);
                setReason('');
                onApplied?.();
              }}
            >
              {move ? t('org.assignTeam') : t('org.allocateSubmit')}
            </Action>
            <Button onClick={() => setQuote(undefined)}>{t('org.sweep.cancel')}</Button>
          </Flexbox>
        </div>
      ) : (
        <div className={orgStyles.formGrid}>
          <Select
            label={t('org.columns.actions')}
            value={move ? 'move' : 'budget'}
            options={[
              { value: 'budget', label: t('org.allocateSubmit') },
              { value: 'move', label: t('org.assignTeam') },
            ]}
            onChange={(value) => setMove(value === 'move')}
          />
          {move ? (
            <Select
              showSearch
              label={t('org.team')}
              options={data.teams.map((row) => ({ label: row.name, value: row.id }))}
              value={teamId}
              onChange={setTeam}
            />
          ) : (
            <>
              <AmountInput unit={unit} value={raw} onChange={setRaw} />
              <PeriodInput value={period} onChange={setPeriod} />
            </>
          )}
          <div className={orgStyles.formSpanFull}>
            {self && !canSelfApprove(data.role, data.members) ? (
              <Text type="secondary">{t('workspace.otherManager')}</Text>
            ) : (
              <Action
                disabled={move ? !team : !amount}
                action={async () =>
                  setQuote({ key, preview: await api.previewWorkspaceEdit.mutate(input) })
                }
              >
                {t('workspace.preview')}
              </Action>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
};
