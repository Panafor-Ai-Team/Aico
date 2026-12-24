import {
  type CreditUnit,
  usdFromMicroUsd,
  WALLET_TOKENS_PER_MICRO_USD,
  walletTokensFromMicroUsd,
} from '@lobechat/business-const';

export { type CreditUnit, creditUnit, usdFromMicroUsd } from '@lobechat/business-const';

export interface Access {
  aiManagerEnabled: boolean;
  assistantsEnabled: boolean;
  managedTeamIds: string[];
  manager: boolean;
  reportingEnabled: boolean;
}

export const isWorkspaceManager = (access: Pick<Access, 'managedTeamIds' | 'manager'>) =>
  access.manager || access.managedTeamIds.length > 0;

/** All managers (Owner, Org Admin, Team Admin) default to USD; regular members stay strictly π. */
export const defaultWorkspaceUnit = (
  access: Pick<Access, 'managedTeamIds' | 'manager'>,
): CreditUnit => (isWorkspaceManager(access) ? 'usd' : 'pi');

export const companionUnit = (unit: CreditUnit): CreditUnit => (unit === 'usd' ? 'pi' : 'usd');

export const destinations = (access: Access) => {
  const management = isWorkspaceManager(access);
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

const integerDigits = (raw: string) =>
  raw
    .trim()
    .replaceAll(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
    .replaceAll(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632));

export const amountInput = (micro: number | string, unit: CreditUnit): string =>
  unit === 'usd' ? usdFromMicroUsd(micro) : walletTokensFromMicroUsd(micro);

// Both display units round-trip to one integer ledger amount. Never round a
// pasted credit or infer the unit from its magnitude or from the target member.
export const parseAmount = (raw: string, unit: CreditUnit) => {
  const normalized = integerDigits(raw);
  if (unit === 'usd') {
    const match = /^(\d{1,10})(?:[.٫](\d{1,6}))?$/.exec(normalized);
    if (!match) return;
    const micro = Number(match[1] + (match[2] ?? '').padEnd(6, '0'));
    return Number.isSafeInteger(micro) ? micro : undefined;
  }
  if (!/^\d{1,18}$/.test(normalized)) return;
  const tokens = BigInt(normalized);
  const step = BigInt(WALLET_TOKENS_PER_MICRO_USD);
  if (tokens % step !== 0n) return;
  const micro = Number(tokens / step);
  return Number.isSafeInteger(micro) ? micro : undefined;
};

export const parseSeats = (raw: string) => {
  const digits = integerDigits(raw);
  if (/^\d{1,8}$/.test(digits) && Number(digits) > 0) return Number(digits);
};

export const formatCredit = (micro: number | string, language: string, unit: CreditUnit) => {
  if (typeof micro === 'number' ? !Number.isSafeInteger(micro) : !/^-?\d+$/.test(micro)) return '—';
  if (unit === 'usd') {
    const dollars = usdFromMicroUsd(micro);
    // Keep the decimal string intact through Intl, including values above 2^53 micro-USD.
    return new Intl.NumberFormat(language, {
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
      style: 'currency',
    }).format(dollars as `${number}`);
  }
  const text = BigInt(walletTokensFromMicroUsd(micro)).toLocaleString(language) + ' π';
  return /^(fa|ar)(-|$)/i.test(language) ? '\u2066' + text + '\u2069' : text;
};

/** Compact π numeric magnitude without the trailing symbol, for pairing with `<PiTokenIcon />`. */
export const compactPiNumber = (micro: number | string, language: string) => {
  if (typeof micro === 'number' ? !Number.isSafeInteger(micro) : !/^-?\d+$/.test(micro)) return '—';
  const tokens = BigInt(walletTokensFromMicroUsd(micro));
  const absolute = tokens < 0n ? -tokens : tokens;
  if (absolute < 1000n) return tokens.toLocaleString(language);
  const millions = absolute >= 1_000_000n;
  const hundredths = tokens / (millions ? 10_000n : 10n);
  const whole = (hundredths / 100n).toLocaleString(language, { useGrouping: false });
  const remainder = Math.abs(Number(hundredths % 100n));
  const fraction = new Intl.NumberFormat(language)
    .formatToParts(remainder / 100)
    .filter((p) => p.type === 'decimal' || p.type === 'fraction')
    .map((p) => p.value)
    .join('');
  return whole + fraction + (millions ? 'M' : 'K');
};

// D-034 truncates compact wallet summaries to two decimals. Keep the
// integer part in BigInt even when formatting very large collective balances.
export const compactCredit = (micro: number | string, language: string, unit: CreditUnit) => {
  if (typeof micro === 'number' ? !Number.isSafeInteger(micro) : !/^-?\d+$/.test(micro)) return '—';
  if (unit === 'usd') return formatCredit(micro, language, unit);
  const text = compactPiNumber(micro, language) + ' π';
  return /^(fa|ar)(-|$)/i.test(language) ? '\u2066' + text + '\u2069' : text;
};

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
