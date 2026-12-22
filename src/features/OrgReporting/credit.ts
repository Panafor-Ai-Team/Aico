import { walletTokensFromMicroUsd } from '@lobechat/business-const';

import { localDay } from './dates';

export function balanceInput(threshold: number | null) {
  return threshold === null ? '' : walletTokensFromMicroUsd(threshold);
}

// Charts accept numeric values only. Keep microdollars as the coordinates
// and format them once in π. Use the exact daily list if any value would round.
export function trendPoints(
  days: { day: string; micro: string }[],
  label: string,
  language: string,
) {
  const points = [];
  for (const day of days) {
    const value = Number(day.micro);
    if (!Number.isSafeInteger(value)) return null;
    points.push({ date: localDay(day.day, language), [label]: value });
  }
  return points;
}
