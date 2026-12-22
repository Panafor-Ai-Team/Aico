import { expect, it } from 'vitest';

import { recommendBudget, teamSuggestion } from './orgRecommendations';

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

it('requires an exhausted budget for general review and a recurring same-category pattern for optimization', () => {
  const general = [1, 2, 3].map((offset) => ({
    signal: 'reviewGeneral' as const,
    category: 'general',
    offset,
    cost: '50',
    total: '100',
    exhausted: true,
  }));
  const manual = general.map((row) => ({
    ...row,
    signal: 'optimizeManual' as const,
    category: 'translation',
    exhausted: false,
  }));
  expect(teamSuggestion(general)).toBe('reviewGeneral');
  expect(teamSuggestion([...manual, ...general])).toBe('reviewGeneral');
  expect(teamSuggestion([{ ...general[0], exhausted: false }, ...general.slice(1)])).toBeNull();
  expect(teamSuggestion(manual)).toBe('optimizeManual');
  for (const change of [{ offset: 2 }, { cost: '49' }, { category: 'sales_support' }]) {
    expect(teamSuggestion([{ ...manual[0], ...change }, ...manual.slice(1)])).toBeNull();
  }
  for (const category of ['unknown', 'learning']) {
    expect(teamSuggestion(manual.map((row) => ({ ...row, category })))).toBeNull();
  }
});
