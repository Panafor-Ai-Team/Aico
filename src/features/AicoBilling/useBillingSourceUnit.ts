import { type CreditUnit, creditUnit } from '@lobechat/business-const';
import { useMemo } from 'react';

import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';

import type { AicoBillingSource } from './types';

// Membership changes independently of the billing cache. Revalidate roles without
// querying the provider or changing the active source and its spendable balance.
export const useOrganizationMemberships = (enabled: boolean) => {
  const actor = useUserStore(userProfileSelectors.userId);
  const { data, error, isLoading, mutate } = useClientDataSWR(
    enabled && actor ? ['org-workspace-membership', actor, undefined] : null,
    () => lambdaClient.organization.getMine.query(),
    {
      dedupingInterval: 1000,
      focusThrottleInterval: 0,
      keepPreviousData: false,
      refreshInterval: 30_000,
      revalidateOnFocus: true,
    },
  );

  return {
    data: enabled && actor && !error && !isLoading ? data : undefined,
    error,
    isLoading,
    mutate,
  };
};

export const useBillingSourceUnit = (sources?: AicoBillingSource[]) => {
  const { data } = useOrganizationMemberships(
    Boolean(sources?.some((item) => item.source === 'organization')),
  );
  return useMemo(() => {
    const roles = new Map(data?.map((org) => [org.id, org.myRole] as const));
    return (source: AicoBillingSource): CreditUnit | undefined => {
      if (source.source === 'personal') return 'pi';
      const role = roles.get(source.organizationId);
      return role ? creditUnit(role) : undefined;
    };
  }, [data]);
};
