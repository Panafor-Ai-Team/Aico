import dayjs from 'dayjs';

import { type UsageLog } from '@/types/usage/usageRecord';

export const computeSpend = (
  data: Pick<UsageLog, 'day' | 'totalSpend'>[],
): {
  today: number;
  yesterday: number;
} => {
  if (!data || data?.length === 0) return { today: 0, yesterday: 0 };

  const today = data.find((log) => dayjs.utc(log.day).isToday())?.totalSpend ?? 0;
  const yesterday = data.find((log) => dayjs.utc(log.day).isYesterday())?.totalSpend ?? 0;

  return { today, yesterday };
};

export const spendPrecision = (amount: number) => (amount !== 0 && Math.abs(amount) < 0.01 ? 6 : 2);

const spendFormats = [2, 6].map(
  (maximumFractionDigits) =>
    new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits }),
);
export const formatSpend = (amount: number) =>
  spendFormats[spendPrecision(amount) === 6 ? 1 : 0].format(amount);
