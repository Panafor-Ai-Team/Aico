export interface Access {
  aiManagerEnabled: boolean;
  assistantsEnabled: boolean;
  managedTeamIds: string[];
  manager: boolean;
  reportingEnabled: boolean;
}

export const destinations = (access: Access) => {
  const management = access.manager || access.managedTeamIds.length > 0;
  return {
    'overview': management,
    'ai-manager': management && access.reportingEnabled && access.aiManagerEnabled,
    'teams': management,
    'members': management,
    'assistants': access.assistantsEnabled,
    'finance': management,
    'settings': access.manager,
    'me': true,
  };
};

export type Section = keyof ReturnType<typeof destinations>;

// The Select trigger treats an empty value as unselected, even if an
// all-teams option with that value exists in the menu.
export const teamFilterProps = (
  teams: { id: string; name: string }[],
  allTeams: string,
  teamId?: string,
) => ({
  placeholder: allTeams,
  value: teamId ?? '',
  options: [
    { label: allTeams, value: '' },
    ...teams.map((team) => ({ label: team.name, value: team.id })),
  ],
});

export const workspacePath = (orgId: string, section: Section, search: string, id?: string) => {
  const source = new URLSearchParams(search);
  const target = new URLSearchParams();
  for (const key of ['from', 'to', 'teamId']) {
    const value = source.get(key);
    if (value) target.set(key, value);
  }
  if (section === 'teams' && id) target.set('teamId', id);
  const base = '/org/' + encodeURIComponent(orgId) + '/' + section;
  return base + (id ? '/' + encodeURIComponent(id) : '') + (target.size ? '?' + target : '');
};

export const openRequest = (request: { expiresAt: string; status: string }, now = Date.now()) =>
  (request.status === 'pending' || request.status === 'escalated') &&
  Date.parse(request.expiresAt) > now;

export const canSelfApprove = (role: string, members: { role: string }[]) =>
  role === 'owner' && members.every((member) => member.role !== 'admin');

// Parse the input as decimal digits, without rounding a sub-microdollar amount.
export const parseAmount = (raw: string) => {
  const normalized = raw
    .trim()
    .replaceAll(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
    .replaceAll(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace('٫', '.')
    .replace(',', '.');
  if (!/^\d+(\.\d{1,6})?$/.test(normalized)) return;
  const [whole, decimal = ''] = normalized.split('.');
  const amount = Number(whole + decimal.padEnd(6, '0'));
  return Number.isSafeInteger(amount) ? amount : undefined;
};

export const usd = (micro: number, language: string) =>
  (micro / 1_000_000).toLocaleString(language, {
    currency: 'USD',
    maximumFractionDigits: 6,
    style: 'currency',
  });

export const localDate = (iso: string, language: string) =>
  new Date(iso).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' });

export const canReviewQuota = (input: {
  approverId: string;
  delegate: boolean;
  managedTeamIds: string[];
  manager: boolean;
  memberId: string;
  memberRole: string;
  memberTeamAdmin: boolean;
  soleOwner: boolean;
  status: string;
  teamCap: number | null;
  teamId: string;
}) => {
  if (input.approverId === input.memberId) return input.manager && input.soleOwner;
  if (input.manager) return true;
  return (
    input.status === 'pending' &&
    input.delegate &&
    input.teamCap !== null &&
    input.managedTeamIds.includes(input.teamId) &&
    input.memberRole === 'member' &&
    !input.memberTeamAdmin
  );
};

export const requestMode = (
  membership:
    | {
        amount: number;
        base: number | null;
        prepaid: number;
        period: string | null;
        teamId: string | null;
      }
    | undefined,
  status: string | null | undefined,
) => {
  if (!membership?.teamId) return 'review';
  if (
    membership.amount === 0 &&
    (!status ||
      status === 'settled' ||
      (status === 'active' && membership.base === 0 && membership.prepaid === 0))
  )
    return 'initial';
  if (
    status !== 'active' ||
    !membership.base ||
    !membership.period ||
    !['daily', 'weekly', 'monthly'].includes(membership.period)
  )
    return 'review';
  return 'increase';
};

export const actionError = (code: string) => {
  switch (code) {
    case 'TEAM_CAP_EXCEEDED': {
      return 'workspace.error.capacity';
    }
    case 'TEAM_SEATS_EXCEEDED': {
      return 'workspace.error.seats';
    }
    case 'STALE_GRANT':
    case 'STALE_MEMBERSHIP':
    case 'REQUEST_UNAVAILABLE':
    case 'STALE_PREVIEW': {
      return 'workspace.error.stale';
    }
    case 'ESCALATION_REQUIRED': {
      return 'workspace.error.escalate';
    }
    case 'INSUFFICIENT_ORG_BALANCE': {
      return 'workspace.error.balance';
    }
    case 'SELF_APPROVAL_FORBIDDEN': {
      return 'workspace.otherManager';
    }
    case 'REVIEW_GRANT':
    case 'EXACT_AMOUNT_REQUIRED': {
      return 'workspace.review';
    }
    case 'LEDGER_REQUIRED': {
      return 'workspace.paused';
    }
  }
};

export const reportLink = (orgId: string, kind: string, end: string | null | undefined) => {
  if (!end || !/^\d{4}-\d\d-\d\d$/.test(end)) return;
  if (kind !== 'reportWeekly' && kind !== 'reportMonthly') return;
  const date = new Date(end);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== end) return;
  date.setUTCDate(kind === 'reportWeekly' ? date.getUTCDate() - 6 : 1);
  const from = date.toISOString().slice(0, 10);
  return workspacePath(orgId, 'overview', '?from=' + from + '&to=' + end);
};

export const invitePath = (orgId: string, search: string) => {
  const path = workspacePath(orgId, 'members', search);
  return path + (path.includes('?') ? '&' : '?') + 'membersTab=invite';
};
