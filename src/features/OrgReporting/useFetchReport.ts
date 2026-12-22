import { createReplica } from 'local-replica/react';
import { useMemo } from 'react';

import { defineReplica } from '@/libs/replica';

// Use a private, memory-only view for this mount and filter. Never show an
// earlier grant's result while a fresh authorization is still outstanding.
export function useFetchReport<P, T>(name: string, fetcher: (input: P) => Promise<T>, params: P) {
  const key = JSON.stringify(params);
  const replica = useMemo(
    () =>
      createReplica(
        defineReplica<P, T>({
          name: 'orgReporting.' + name,
          key: () => key,
          storage: 'memory',
          version: 1,
        }),
        { fetcher },
      ),
    [name, fetcher, key],
  );
  return replica.useReplica(params, {
    refreshInterval: 30000,
    focusThrottleInterval: 0,
    revalidateOnFocus: true,
  });
}
