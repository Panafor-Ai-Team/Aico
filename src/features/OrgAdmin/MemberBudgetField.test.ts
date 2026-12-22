import { expect, it } from 'vitest';

import { budgetMicro } from './MemberBudgetField';

it('submits the same exact cap in each display unit and ignores stale fields', () => {
  expect(budgetMicro({ amountPi: '20000020', amountUsd: '5000' }, 'pi', 'en-US')).toBe(1_000_001);
  expect(budgetMicro({ amountPi: '5000', amountUsd: '۱٫۰۰۰۰۰۱' }, 'usd', 'en-US')).toBe(1_000_001);
  expect(budgetMicro({ amountPi: '20000020' }, 'usd', 'en-US')).toBeUndefined();
  expect(budgetMicro({ amountUsd: '20' }, 'pi', 'en-US')).toBeUndefined();
});

it('rejects zero and imprecise caps instead of rounding or disabling a budget', () => {
  for (const amountUsd of ['0', '-1', '0.0000009', '1e3', '1,234']) {
    expect(budgetMicro({ amountUsd }, 'usd', 'en-US')).toBeUndefined();
  }
  for (const amountPi of ['0', '-20', '21', '0.1']) {
    expect(budgetMicro({ amountPi }, 'pi', 'en-US')).toBeUndefined();
  }
});

it('accepts a decimal comma only in French USD inputs without grouping', () => {
  expect(budgetMicro({ amountUsd: '1,000001' }, 'usd', 'fr-FR')).toBe(1_000_001);
  expect(budgetMicro({ amountUsd: '1,000001' }, 'usd', 'en-US')).toBeUndefined();
  expect(budgetMicro({ amountUsd: '1 234,56' }, 'usd', 'fr-FR')).toBeUndefined();
  expect(budgetMicro({ amountPi: '1,000' }, 'pi', 'fr-FR')).toBeUndefined();
});
