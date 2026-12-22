import { expect, it } from 'vitest';

import { formatCredit, parseAmount } from '@/features/OrgWorkspace/policy';

import { balanceInput, trendPoints } from './credit';

it.each([
  { unit: 'pi', smallest: '20', amount: '24691340' },
  { unit: 'usd', smallest: '0.000001', amount: '1.234567' },
] as const)(
  'round-trips a $unit alert without changing the stored threshold',
  ({ unit, smallest, amount }) => {
    expect(balanceInput(null, unit)).toBe('');
    expect(balanceInput(1, unit)).toBe(smallest);
    expect(balanceInput(1_234_567, unit)).toBe(amount);
    expect(parseAmount(balanceInput(Number.MAX_SAFE_INTEGER, unit), unit)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  },
);

it('formats trend labels exactly and falls back to the unrounded list above the safe chart range', () => {
  const day = { day: '2026-01-01', micro: '1000000' };
  const [point] = trendPoints([day], 'billed', 'en-US') ?? [];
  expect(formatCredit(point.billed, 'en-US', 'usd')).toBe('$1.00');
  expect(formatCredit(point.billed, 'en-US', 'pi')).toBe('20,000,000 π');
  const large = { ...day, micro: '9007199254740993' };
  expect(trendPoints([day, large], 'billed', 'en-US')).toBeNull();
  expect(formatCredit(large.micro, 'en-US', 'usd')).toBe('$9,007,199,254.740993');
  expect(formatCredit(large.micro, 'en-US', 'pi')).toBe('180,143,985,094,819,860 π');
});
