import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { toastAicoError } from '@/business/client/resolveAicoErrorMessage';
import { createBudgetSweepModal } from '@/features/OrgAdmin/BudgetSweepModal';
import { presentInviteLink } from '@/features/OrgAdmin/InviteLinkModal';
import { type CreditUnit } from '@/features/OrgWorkspace/policy';
import type { WorkspaceProps } from '@/features/OrgWorkspace/types';
import { lambdaClient } from '@/libs/trpc/client';
import type { orgReportingService } from '@/services/orgReporting';

type Proposal = NonNullable<Awaited<ReturnType<typeof orgReportingService.ask>>['action']>;
const api = lambdaClient.organization;
type Preview = Awaited<ReturnType<typeof api.previewWorkspaceEdit.mutate>>;

// Only an explicit user interaction can invoke a write. Use the same signed-in
// tRPC client, validation, quotas and audit path as a manual workspace edit.
export function useManagerProposal({
  action,
  workspace,
  unit = 'usd',
  onDone,
}: {
  action: Proposal;
  workspace: WorkspaceProps;
  unit?: CreditUnit;
  onDone: (applied: boolean) => void;
}) {
  const { t: aico } = useTranslation('aico');
  const { orgId, orgName, data } = workspace;
  const [approved, setApproved] = useState(false);
  const [source, setSource] = useState<string>();
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const pending = useRef(false);
  const { name, input } = action;
  const settings = input.settings as Record<string, unknown> | undefined;
  const needsApproval = name === 'changeOrgAssistant' && Boolean(settings?.source);
  const deleting = name === 'deleteOrganization';
  const [reason, setReason] = useState('');

  const edit = name === 'applyWorkspaceEdit';
  const memberIds = Array.isArray(input.memberIds)
    ? input.memberIds
    : [input.memberId ?? input.orgMemberId];
  const teamNames = data.teams
    .filter((m) => [input.teamId, input.destinationTeamId, input.targetTeamId].includes(m.id))
    .map((m) => m.name);
  const targets = data.members.filter((m) => memberIds.includes(m.id)).map((m) => m.name);
  const self =
    (edit && memberIds.includes(data.id)) ||
    (name === 'decideQuota' &&
      input.decision === 'approve' &&
      data.requests.some((r) => r.id === input.requestId && r.orgMemberId === data.id));
  const complete = () => {
    setDone(true);
    onDone(true);
  };
  const apply = async () => {
    if (
      pending.current ||
      done ||
      input.orgId !== orgId ||
      (needsApproval && !approved) ||
      (self && !reason.trim())
    )
      return;
    pending.current = true;
    setBusy(true);
    try {
      if (name === 'sweepAllMemberBudgets') {
        createBudgetSweepModal({
          unit,
          orgName,
          onCompleted: complete,
          loadPreview: () => api.previewMemberBudgetSweep.query({ orgId }),
          executeSweep: (idempotencyKey) =>
            api.sweepAllMemberBudgets.mutate({ orgId, confirm: true, idempotencyKey }),
        });
        return;
      }
      if (name === 'getInviteLink') {
        presentInviteLink(
          (await api.getInviteLink.query({ orgId, inviteId: String(input.inviteId) })).inviteUrl,
        );
      } else if (name === 'inviteMember') {
        const invitation = await api.inviteMember.mutate(
          input as Parameters<typeof api.inviteMember.mutate>[0],
        );
        presentInviteLink(invitation.inviteUrl);
      } else if (name === 'reviewOrgAssistantSource') {
        setSource(
          await api.reviewOrgAssistantSource.mutate({
            orgId,
            id: String(input.id),
            version: Number(input.version),
          }),
        );
        return;
      } else if (edit) {
        const args = input as Parameters<typeof api.previewWorkspaceEdit.mutate>[0];
        if (!preview) {
          setPreview(await api.previewWorkspaceEdit.mutate(args));
          return;
        }
        await api.applyWorkspaceEdit.mutate({
          ...args,
          orgId,
          preview: preview.preview,
          confirmSelf: self,
          reason: reason.trim() || undefined,
        });
      } else if (deleting) {
        if (confirmation !== orgName) return;
        await api.deleteOrganization.mutate({ orgId, confirmName: confirmation });
      } else {
        // The server validated this input against this exact procedure's schema.
        const mutate = api[name].mutate as (values: Record<string, unknown>) => Promise<unknown>;
        await mutate({
          ...input,
          orgId,
          ...(needsApproval ? { settings: { ...settings, sourceApproved: approved } } : {}),
          ...(self ? { confirmSelf: true, reason: reason.trim() } : {}),
        });
      }
      complete();
    } catch (error) {
      setPreview(undefined);
      toastAicoError(error, aico, 'workspace.saveFailed');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const cancel = () => {
    if (!pending.current && !done) {
      setDone(true);
      onDone(false);
    }
  };
  return {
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
  };
}
