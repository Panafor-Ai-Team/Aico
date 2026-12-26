import { Button, Flexbox, Input, Text } from '@lobehub/ui';
import { useTranslation } from 'react-i18next';

import { formatCredit } from '@/features/OrgWorkspace/policy';

import { useManagerProposal } from './useManagerProposal';

export function ManagerProposal(props: Parameters<typeof useManagerProposal>[0]) {
  const { t, i18n } = useTranslation('orgReporting');
  const { t: aico } = useTranslation('aico');
  const { t: assistants } = useTranslation('orgAssistants');
  const {
    workspace: { data, orgName },
    unit = 'usd',
    action: { name, input },
  } = props;
  const {
    source,
    done,
    targets,
    teamNames,
    preview,
    needsApproval,
    approved,
    setApproved,
    self,
    reason,
    setReason,
    deleting,
    confirmation,
    setConfirmation,
    busy,
    apply,
    cancel,
    edit,
  } = useManagerProposal(props);
  if (source)
    return (
      <div dir="auto" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {source}
      </div>
    );
  if (done) return <Text role="status">{t('manager.applied')}</Text>;
  return (
    <Flexbox gap={8}>
      <Text strong>
        {t('manager.review')} · {orgName}
      </Text>
      <Text strong dir="auto">
        {t(`manager.action.${name}`)}
      </Text>
      <Text dir="auto">{[...targets, ...teamNames].join(', ')}</Text>
      {name === 'removeWorkspaceMember' && (
        <Text type="danger">{aico('workspace.removeHint', { name: targets.join(', ') })}</Text>
      )}
      {name === 'transferOwnership' && (
        <Text type="danger">
          {aico('workspace.transferHint', { name: targets.join(', '), org: orgName })}
        </Text>
      )}
      {name === 'revokeMemberBudget' && (
        <Text>
          {formatCredit(
            data.members.find((m) => m.id === input.orgMemberId)?.amount ?? 0,
            i18n.language,
            unit,
          )}
        </Text>
      )}
      {typeof input.amount === 'number' && (
        <Text>{formatCredit(input.amount, i18n.language, unit)}</Text>
      )}
      <pre dir="ltr" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {JSON.stringify(input, null, 2).replaceAll(
          /[\u202A-\u202E\u2066-\u2069]/g,
          (c) => '\\u' + c.charCodeAt(0).toString(16),
        )}
      </pre>
      {preview?.walletDelta != null && (
        <Text>
          {t('manager.delta', { amount: formatCredit(preview.walletDelta, i18n.language, unit) })}
        </Text>
      )}
      {needsApproval && (
        <label>
          <input
            checked={approved}
            type="checkbox"
            onChange={(event) => setApproved(event.target.checked)}
          />{' '}
          {assistants('sourceConfirm')}
        </label>
      )}
      {self && (
        <Input
          placeholder={t('manager.reason')}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      )}
      {deleting && (
        <Input
          placeholder={t('manager.typeName', { orgName })}
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
        />
      )}
      <Flexbox horizontal gap={8}>
        <Button
          danger
          loading={busy}
          disabled={
            busy ||
            (needsApproval && !approved) ||
            (self && !reason.trim()) ||
            (deleting && confirmation !== orgName)
          }
          onClick={apply}
        >
          {(edit && !preview) || name === 'sweepAllMemberBudgets'
            ? aico('workspace.preview')
            : t('manager.apply')}
        </Button>
        <Button disabled={busy} onClick={cancel}>
          {aico('org.sweep.cancel')}
        </Button>
      </Flexbox>
    </Flexbox>
  );
}
