import { expect, it } from 'vitest';

import { formatCredit, parseAmount } from '@/features/OrgWorkspace/policy';

import { balanceInput, trendPoints } from './credit';

it('round-trips a report alert through whole π without changing the stored threshold', () => {
  expect(balanceInput(null)).toBe('');
  expect(balanceInput(1)).toBe('20');
  expect(balanceInput(1_000_000)).toBe('20000000');
  expect(parseAmount(balanceInput(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
});

it('formats trend labels exactly and falls back to the unrounded list above the safe chart range', () => {
  const day = { day: '2026-01-01', micro: '1000000' };
  const [point] = trendPoints([day], 'billed', 'en-US') ?? [];
  expect(formatCredit(point.billed, 'en-US')).toBe('20,000,000 π');
  const large = { ...day, micro: '9007199254740993' };
  expect(trendPoints([day, large], 'billed', 'en-US')).toBeNull();
  expect(formatCredit(large.micro, 'en-US')).toBe('180,143,985,094,819,860 π');
});
