import { expect, it } from 'vitest';

import { summarizeCells } from './orgReportingService';

const row = {
  assistants: 5,
  assistantUsers: 3,
  otherUsers: 0,
  samples: 5,
  otherSamples: 0,
  category: 'learning',
  day: '2026-01-01',
  estimated: '0',
  estimates: 0,
  micro: '10000000',
  people: 3,
  requests: 5,
  team: 'a',
  unresolved: 0,
  zone: 1,
};
const today = '2026-02-01';

it('suppresses the entire overlapping breakdown on either privacy boundary or an incomplete day', () => {
  for (const change of [
    { people: 2 },
    { requests: 4 },
    { samples: 4 },
    { category: null },
    { team: null },
    { day: today },
    { unresolved: 1 },
  ]) {
    const report = summarizeCells(
      [row, { ...row, category: 'general', team: 'b', ...change }],
      false,
      today,
      true,
    );
    expect(report.breakdown).toEqual([]);
    expect(report.micro).toBe('20000000');
    expect(report.coverage).toBeNull();
  }
});

it('distinguishes learning, unknown, and absent coverage and never assumes a budget', () => {
  const report = summarizeCells(
    [row, { ...row, category: 'unknown', micro: '30000000' }],
    false,
    today,
    true,
  );
  expect(report.breakdown).toMatchObject([
    { category: 'learning', spendPercent: 25, budgetPercent: null },
    { category: 'unknown', spendPercent: 75 },
  ]);
  expect(summarizeCells([row], false, today, false).breakdown).toEqual([]);
  expect(summarizeCells([row], true, today, true).breakdown).toEqual([]);
  expect(
    summarizeCells([{ ...row, micro: '0' }], false, today, true).breakdown[0].spendPercent,
  ).toBeNull();
});

it('withholds the residual where subtracting assistant counts would isolate one user', () => {
  const report = summarizeCells([{ ...row, requests: 6, otherUsers: 1 }], false, today, true);
  expect(report.assistantRequests).toBeNull();
});
