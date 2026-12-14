'use client';

import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import Statistic from '@/components/Statistic';
import StatisticCard from '@/components/StatisticCard';
import TitleWithPercentage from '@/components/StatisticCard/TitleWithPercentage';

import { type UsageChartProps } from '../../../types';
import { computeSpend, formatSpend, spendPrecision } from './computeSpend';

const TodaySpend = memo<UsageChartProps>(({ data, isLoading }) => {
  const { t } = useTranslation('auth');

  const { today, yesterday } = computeSpend(data || []);

  return (
    <StatisticCard
      loading={isLoading}
      statistic={{
        description: (
          <Statistic title={t('usage.cards.today.yesterday')} value={formatSpend(yesterday)} />
        ),
        precision: spendPrecision(today),
        prefix: '$',
        value: today,
      }}
      title={
        <TitleWithPercentage
          count={today}
          prvCount={yesterday}
          title={t('usage.cards.today.title')}
        />
      }
    />
  );
});

export default TodaySpend;
