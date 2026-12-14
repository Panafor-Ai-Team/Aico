import dayjs from 'dayjs';
import isToday from 'dayjs/plugin/isToday';
import isYesterday from 'dayjs/plugin/isYesterday';
import utc from 'dayjs/plugin/utc';
import { expect, it } from 'vitest';

import { calcGrowthPercentage } from '@/components/StatisticCard/growthPercentage';

import { computeSpend, formatSpend, spendPrecision } from './computeSpend';

it('preserves daily and monthly amounts down to a microdollar', () => {
  expect(spendPrecision(1)).toBe(2);
  expect(formatSpend(0.000001)).toBe('0.000001');
  expect(formatSpend(0.001)).toBe('0.001');
});

dayjs.extend(utc);
dayjs.extend(isToday);
dayjs.extend(isYesterday);

it('compares the raw spend before rounding for display', () => {
  const today = dayjs();
  const result = computeSpend([
    { day: today.format('YYYY-MM-DD'), totalSpend: 0.0015 },
    { day: today.subtract(1, 'day').format('YYYY-MM-DD'), totalSpend: 0.001 },
  ]);
  expect(result).toEqual({ today: 0.0015, yesterday: 0.001 });
  expect(calcGrowthPercentage(Number(result.today), Number(result.yesterday))).toBeCloseTo(50);
});
