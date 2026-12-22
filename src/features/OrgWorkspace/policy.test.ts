import { describe, expect, it } from 'vitest';

import {
  actionError,
  canReviewQuota,
  canSelfApprove,
  compactCredit,
  destinations,
  formatCredit,
  invitePath,
  openRequest,
  parseAmount,
  parseSeats,
  reportLink,
  requestMode,
  teamFilterProps,
  workspacePath,
} from './policy';

const member = {
  aiManagerEnabled: true,
  assistantsEnabled: true,
  managedTeamIds: [],
  manager: false,
  reportingEnabled: true,
};
describe('workspace access', () => {
  it('keeps member-only pages independent of the manager landing page', () => {
    expect(destinations(member)).toEqual({
      'ai-manager': false,
      'assistants': true,
      'finance': false,
      'me': true,
      'members': false,
      'overview': false,
      'settings': false,
      'teams': false,
    });
  });
  it('excludes settings from delegated administration and hides disabled services', () => {
    expect(
      destinations({
        ...member,
        managedTeamIds: ['t'],
        reportingEnabled: false,
        assistantsEnabled: false,
      }),
    ).toEqual({
      'ai-manager': false,
      'assistants': false,
      'finance': true,
      'me': true,
      'members': true,
      'overview': true,
      'settings': false,
      'teams': true,
    });
    expect(destinations({ ...member, manager: true, aiManagerEnabled: false })).toMatchObject({
      'ai-manager': false,
      'settings': true,
    });
  });
  it('keeps only report dates and scope across navigation, with the destination team taking precedence', () => {
    const search = '?from=2026-01-01&to=2026-01-31&request=1&teamId=old&assistantId=private';
    expect(workspacePath('a/b', 'members', search, 'h#i')).toBe(
      '/org/a%2Fb/members/h%23i?from=2026-01-01&to=2026-01-31&teamId=old',
    );
    expect(workspacePath('a', 'teams', search, 'new')).toBe(
      '/org/a/teams/new?from=2026-01-01&to=2026-01-31&teamId=new',
    );
  });
  it('opens the invitation tab without carrying private request or assistant context', () => {
    expect(invitePath('org', '?teamId=team&request=1&assistantId=x')).toBe(
      '/org/org/members?teamId=team&membersTab=invite',
    );
    expect(invitePath('org', '')).toBe('/org/org/members?membersTab=invite');
  });
  it('limits self-approval to the owner without another manager', () => {
    const roster = [{ role: 'owner' }, { role: 'member' }];
    expect(canSelfApprove('owner', roster)).toBe(true);
    expect(canSelfApprove('member', roster)).toBe(false);
    expect(canSelfApprove('owner', [...roster, { role: 'admin' }])).toBe(false);
  });
});

describe('workspace requests', () => {
  const expiresAt = '2026-02-01T00:00:00.000Z';
  const boundary = Date.parse(expiresAt);
  it.each(['pending', 'escalated'])('prevents duplicate %s requests until expiry', (status) => {
    expect(openRequest({ expiresAt, status }, boundary - 1)).toBe(true);
    expect(openRequest({ expiresAt, status }, boundary)).toBe(false);
  });
  it.each(['approved', 'rejected', 'expired', 'cancelled', 'unknown'])(
    'does not block another request after %s',
    (status) => {
      expect(openRequest({ expiresAt, status }, boundary - 1)).toBe(false);
    },
  );
  it.each([
    ['۲۰', 1],
    ['٣٠٠٠', 150],
    ['5000', 250],
    ['0', 0],
    ['20000000', 1000000],
    ['180143985094819820', Number.MAX_SAFE_INTEGER],
  ] as const)('converts π to exact ledger units for %s', (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });
  it('keeps seat counts independent of wallet units', () => {
    expect(parseSeats('۳')).toBe(3);
    expect(parseSeats('٣')).toBe(3);
    expect(parseSeats('1.5')).toBeUndefined();
    expect(parseSeats('0')).toBeUndefined();
  });
  it('renders exact signed credits without rounding or losing string precision', () => {
    expect(formatCredit(-1, 'en-US')).toBe('-20 π');
    expect(formatCredit('9007199254740993', 'en-US')).toBe('180,143,985,094,819,860 π');
    expect(formatCredit(1, 'fa-IR')).toContain('۲۰');
    expect(formatCredit(0, 'fr-FR')).toBe('0 π');
  });
  it.each([
    '',
    '1e5',
    '-12',
    'Infinity',
    '1.25',
    '۱٫۵',
    '1,000.00',
    '1,000',
    '19',
    '21',
    '180143985094819840',
  ])('rejects unsafe inputs including %s', (input) => {
    expect(parseAmount(input)).toBeUndefined();
  });
});

describe('quota requests and approvals', () => {
  const grant = { teamId: 'a', amount: 10, prepaid: 0, base: 10, period: 'monthly' };
  const delegate = {
    approverId: 'admin',
    memberId: 'member',
    delegate: true,
    managedTeamIds: ['a'],
    manager: false,
    memberRole: 'member',
    memberTeamAdmin: false,
    soleOwner: false,
    status: 'pending',
    teamCap: 100,
    teamId: 'a',
  };
  it('separates initial requests, current increases and unsupported grants', () => {
    expect(requestMode(grant, 'active')).toBe('increase');
    expect(requestMode({ ...grant, amount: 0, base: 0 }, 'active')).toBe('initial');
    expect(requestMode({ ...grant, amount: 0, base: 0, prepaid: 12 }, 'active')).toBe('review');
    expect(requestMode({ ...grant, amount: 0, base: null }, 'active')).toBe('review');
    expect(requestMode({ ...grant, amount: 0, base: null }, 'settled')).toBe('initial');
    expect(requestMode({ ...grant, amount: 0, base: null }, null)).toBe('initial');
    expect(requestMode({ ...grant, base: null }, 'active')).toBe('review');
    expect(requestMode({ ...grant, period: 'total' }, 'active')).toBe('review');
    expect(requestMode({ ...grant, teamId: null }, 'active')).toBe('review');
    expect(requestMode(grant, 'renewal_failed')).toBe('review');
    expect(requestMode(grant, 'renewal_pending')).toBe('review');
    expect(requestMode(undefined, 'active')).toBe('review');
  });
  it('permits only an organization manager to review escalated requests', () => {
    expect(canReviewQuota(delegate)).toBe(true);
    expect(canReviewQuota({ ...delegate, status: 'escalated' })).toBe(false);
    expect(canReviewQuota({ ...delegate, status: 'escalated', manager: true })).toBe(true);
  });
  it.each([
    { teamCap: null },
    { delegate: false },
    { memberTeamAdmin: true },
    { teamId: 'b' },
    { memberRole: 'admin' },
    { memberRole: 'owner' },
    { memberId: 'admin' },
  ])('rejects invalid delegated approvals %o', (override) => {
    expect(canReviewQuota({ ...delegate, ...override })).toBe(false);
  });
  it('uses a dedicated escalation prompt for a delegated funding shortfall', () => {
    expect(actionError('ESCALATION_REQUIRED')).toBe('workspace.error.escalate');
    expect(actionError('STALE_PREVIEW')).toBe('workspace.error.stale');
    expect(actionError('unexpected internal message')).toBeUndefined();
  });
});

describe('notification report boundaries', () => {
  it('opens the precise delivery window independently of current URL scope and local timezone', () => {
    expect(reportLink('org', 'reportWeekly', '2027-01-02')).toBe(
      '/org/org/overview?from=2026-12-27&to=2027-01-02',
    );
    expect(reportLink('org', 'reportMonthly', '2024-02-29')).toBe(
      '/org/org/overview?from=2024-02-01&to=2024-02-29',
    );
    expect(reportLink('org', 'reportMonthly', '2025-02-29')).toBeUndefined();
    expect(reportLink('org', 'reportWeekly', null)).toBeUndefined();
    expect(reportLink('org', 'assigned', '2027-01-01')).toBeUndefined();
  });
});

it('labels an empty team scope on the trigger and keeps the all-teams option available', () => {
  const teams = [{ id: 'team-1', name: 'Studio' }];
  const label = 'Toutes les équipes';
  expect(teamFilterProps(teams, label)).toEqual({
    placeholder: label,
    value: '',
    options: [
      { label, value: '' },
      { label: 'Studio', value: 'team-1' },
    ],
  });
  expect(teamFilterProps(teams, label, 'team-1').value).toBe('team-1');
});

it('truncates wallet summaries without rounding a balance up or losing precision on export', () => {
  expect(compactCredit('49999', 'en-US')).toBe('999.98K π');
  expect(compactCredit(-50000, 'en-US')).toBe('-1M π');
  expect(compactCredit(1250000, 'fr-FR')).toBe('25M π');
  expect(compactCredit(75000, 'fa-IR')).toContain('۱٫۵M');
  expect(compactCredit('9007199254740993', 'en-US')).toBe('180143985094.81M π');
  expect(formatCredit('49999', 'en-US')).toBe('999,980 π');
});
