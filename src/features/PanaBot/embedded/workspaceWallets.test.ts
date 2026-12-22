import { expect, it } from 'vitest';

import { workspaceWallets } from './workspaceWallets';

const wallets = [
  { label: 'Personal', organizationId: null },
  { label: 'Business', organizationId: 'org' },
];
const balances = wallets.map(({ organizationId }) => ({
  organizationId,
  remainingPi: '20000020',
  stale: false,
}));

it('renders only the managed organization in exact USD and keeps the bridge values in π', () => {
  for (const myRole of ['owner', 'admin', 'member']) {
    const result = workspaceWallets(wallets, balances, new Map(), [{ id: 'org', myRole }], 'en-US');
    expect(result[0].balance).toMatchObject({ amount: '20M', unit: 'pi' });
    expect(result[1].balance).toMatchObject(
      myRole === 'member' ? { amount: '20M', unit: 'pi' } : { amount: '$1.000001', unit: 'usd' },
    );
    expect(balances[1].remainingPi).toBe('20000020');
    const revoked = workspaceWallets(result, balances, new Map(), undefined, 'en-US');
    expect(revoked[1].balance).toBeUndefined();
    expect(revoked[0].balance).toEqual(result[0].balance);
  }
});

it('respects pending deductions, lower observed balances, and stale flags', () => {
  const members = [{ id: 'org', myRole: 'admin' }];
  const pending = new Map([['org', { estimatedRemainingPi: 20 }]]);
  expect(workspaceWallets(wallets, balances, pending, members, 'en-US')[1].balance).toEqual({
    amount: '$0.000001',
    stale: false,
    unit: 'usd',
    updating: true,
  });
  const zero = [{ organizationId: 'org', remainingPi: '0', stale: true }];
  expect(workspaceWallets(wallets, zero, pending, members, 'en-US')[1].balance).toEqual({
    amount: '$0.00',
    stale: true,
    unit: 'usd',
    updating: true,
  });
});

it('does not round confirmed balances through Number or invent fractional ledger units', () => {
  const members = [{ id: 'org', myRole: 'owner' }];
  const read = (remainingPi: string) =>
    workspaceWallets(
      wallets,
      [{ organizationId: 'org', remainingPi, stale: false }],
      new Map(),
      members,
      'en-US',
    )[1].balance;
  expect(read('180143985094819860')?.amount).toBe('$9,007,199,254.740993');
  expect(read('1')).toBeUndefined();
  expect(read('invalid')).toBeUndefined();
});
