// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import {
  disabledManagerAdapter,
  managerNarrative,
  type ManagerPlatformAdapter,
  managerReservation,
  selectManagerTool,
} from './managerQuestions';

const range = { from: '2026-03-01', to: '2026-03-14' };
describe('local manager question routing', () => {
  it.each([
    ['How much did we spend?', 'summary'],
    ['چقدر هزینه کردیم؟', 'summary'],
    ['Combien avons-nous dépensé ?', 'summary'],
    ['我们花费了多少？', 'summary'],
    ['What was our daily spend from 2026-03-01 to 2026-03-14?', 'trend'],
    ['چه موضوع‌هایی داشتیم؟', 'topics'],
    ['Compare les membres', 'members'],
    ['助手用量是多少？', 'assistants'],
    ['Any budget recommendations?', 'recommendations'],
  ])('selects a single read-only tool for %s', (question, expected) => {
    expect(selectManagerTool(question, range)).toBe(expected);
  });
  it.each([
    '',
    '  ',
    'How much from 2024-03-01 to 2024-03-14?',
    'usage on 2026-03-06',
    'هزینه ۲۰۲۶/۰۱/۰۱ چقدر بود؟',
    'show me private messages',
    'cost\nsecret',
    'cost'.repeat(110),
  ])('rejects unsupported or conflicting question %s', (question) => {
    expect(() => selectManagerTool(question, range)).toThrow('MANAGER_QUESTION_UNSUPPORTED');
  });
});

describe('platform-only narrative contract', () => {
  const limits = { maxTokens: 120, dailyMicroUsd: 500, dailyTokens: 300 };
  const used = { tokens: 200, microUsd: 480 };
  const ceiling = { tokens: 100, microUsd: 20 };
  const citation = 'a'.repeat(64);
  const response = { tool: 'summary', citation, narrative: 'period', tokens: 60, microUsd: 18 };
  const generate = vi.fn(async () => response);
  const adapter: ManagerPlatformAdapter = {
    approved: true,
    billing: 'platform',
    ceiling,
    generate,
  };
  it('requires explicit approval and independent configured token and cost ceilings', async () => {
    expect(managerReservation(disabledManagerAdapter, limits, used)).toBeUndefined();
    expect(managerReservation(adapter, limits, used)).toEqual(ceiling);
    expect(managerReservation(adapter, { ...limits, dailyTokens: 0 }, used)).toBeUndefined();
    expect(managerReservation(adapter, { ...limits, maxTokens: 99 }, used)).toBeUndefined();
    expect(managerReservation(adapter, { ...limits, dailyMicroUsd: 499 }, used)).toBeUndefined();
    expect(managerReservation(adapter, { ...limits, dailyTokens: 299 }, used)).toBeUndefined();
    expect(await managerNarrative(adapter, undefined, 'summary', citation)).toBeNull();
    expect(
      await managerNarrative({ ...adapter, approved: false }, ceiling, 'summary', citation),
    ).toBeNull();
    expect(generate).not.toHaveBeenCalled();
  });
  it('never exposes history or question text to the isolated adapter', async () => {
    expect(await managerNarrative(adapter, ceiling, 'summary', citation)).toBe('period');
    expect(generate).toHaveBeenCalledWith({
      tool: 'summary',
      citation,
      signal: expect.any(AbortSignal),
    });
  });
  it.each([
    { citation: 'b'.repeat(64) },
    { tool: 'members' },
    { tokens: 101 },
    { tokens: -1 },
    { microUsd: 21 },
    { narrative: 'invented number' },
    { link: 'unknown' },
    { amount: 1 },
  ])('falls back on an invalid response %o', async (override) => {
    const bad = { ...adapter, generate: async () => ({ ...response, ...override }) };
    expect(await managerNarrative(bad, ceiling, 'summary', citation)).toBeNull();
  });
  it('returns no advisory when a provider fails', async () => {
    expect(
      await managerNarrative(
        {
          ...adapter,
          generate: async () => {
            throw new Error('provider details');
          },
        },
        ceiling,
        'summary',
        citation,
      ),
    ).toBeNull();
  });
});
