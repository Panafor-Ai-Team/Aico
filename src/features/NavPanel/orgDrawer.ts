import { useSyncExternalStore } from 'react';

const narrow = () => window.matchMedia?.('(max-width: 767px)');
const subscribe = (notify: () => void) => {
  const query = narrow();
  query?.addEventListener?.('change', notify);
  return () => query?.removeEventListener?.('change', notify);
};

export const shouldUseOrgDrawer = (key: string, compact: boolean) => key === 'org' && compact;
export const useOrgDrawer = (key: string) =>
  useSyncExternalStore(
    subscribe,
    () => shouldUseOrgDrawer(key, !!narrow()?.matches),
    () => false,
  );
