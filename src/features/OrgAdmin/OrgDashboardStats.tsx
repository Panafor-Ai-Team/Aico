import { UsersIcon, WalletIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import StatisticCard from '@/components/StatisticCard';
import { aicoPanelStyles } from '@/features/AicoPanels';
import { compactCredit, type CreditUnit } from '@/features/OrgWorkspace/policy';

interface OrgDashboardStatsProps {
  dashboard?: {
    allocatedMicroUsd: string;
    memberCount: number;
    settledUsageMicroUsd: string;
    unallocatedMicroUsd: string;
  };
  unit: CreditUnit;
}

export const OrgDashboardStats = ({ dashboard, unit }: OrgDashboardStatsProps) => {
  const { i18n, t } = useTranslation('aico');
  const compact = (micro?: string) =>
    micro === undefined ? '—' : compactCredit(micro, i18n.language, unit);
  return (
    <div className={aicoPanelStyles.grid}>
      <StatisticCard
        title={t('org.stat.unallocated')}
        statistic={{
          prefix: <WalletIcon size={16} />,
          value: compact(dashboard?.unallocatedMicroUsd),
        }}
      />
      <StatisticCard
        title={t('org.stat.allocated')}
        statistic={{
          value: compact(dashboard?.allocatedMicroUsd),
        }}
      />
      <StatisticCard
        title={t('org.stat.used')}
        statistic={{
          value: compact(dashboard?.settledUsageMicroUsd),
        }}
      />
      <StatisticCard
        statistic={{ prefix: <UsersIcon size={16} />, value: dashboard?.memberCount ?? 0 }}
        title={t('org.stat.members')}
      />
    </div>
  );
};
