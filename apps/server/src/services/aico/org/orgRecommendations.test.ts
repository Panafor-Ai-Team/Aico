import { expect, it } from 'vitest';

import { recommendBudget } from './orgRecommendations';

const cycles = [3, 2, 1].map((epoch) => ({
  epoch,
  period: 'weekly',
  spent: '25',
  funded: '100',
  requests: 0,
  valid: true,
}));

it('uses three consecutive comparable periods with evidence in each', () => {
  expect(recommendBudget(cycles)).toBe('reclaim');
  expect(recommendBudget(cycles.slice(0, 2))).toBe('learning');
  for (const change of [{ epoch: 0 }, { funded: '50' }, { period: 'monthly' }, { valid: false }]) {
    expect(recommendBudget([...cycles.slice(0, 2), { ...cycles[2], ...change }])).toBe('learning');
  }
  expect(recommendBudget(cycles.map((c) => ({ ...c, spent: '95', requests: 1 })))).toBe('increase');
  expect(recommendBudget(cycles.map((c) => ({ ...c, spent: '95' })))).toBe('stable');
  expect(recommendBudget(cycles.map((c) => ({ ...c, spent: '26' })))).toBe('stable');
});
