import { createContext, type ReactNode, use, useCallback, useMemo, useState } from 'react';

import { openRequest } from './policy';
import type { Workspace } from './types';

const MAX_SEEN_IDS = 200;

export const openManagerRequestIds = (
  data?: Pick<Workspace, 'id' | 'manager' | 'requests'>,
): string[] => {
  if (!data) return [];
  return data.requests
    .filter((row) => (data.manager || row.orgMemberId !== data.id) && openRequest(row))
    .map((row) => row.id);
};

export const readSeenIds = (storageKey: string): string[] => {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string').slice(-MAX_SEEN_IDS)
      : [];
  } catch {
    return [];
  }
};

export const writeSeenIds = (storageKey: string, ids: readonly string[]) => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(ids.slice(-MAX_SEEN_IDS)));
  } catch {
    /* Storage can be unavailable in private mode. */
  }
};

export const unseenIds = (currentIds: readonly string[], seenIds: readonly string[]): string[] => {
  if (currentIds.length === 0) return [];
  const seen = new Set(seenIds);
  return currentIds.filter((id) => !seen.has(id));
};

export const mergeSeenIds = (
  seenIds: readonly string[],
  idsToMark: readonly string[],
  limit = MAX_SEEN_IDS,
): string[] => {
  if (idsToMark.length === 0) return [...seenIds];
  const merged = new Set(seenIds);
  for (const id of idsToMark) merged.add(id);
  const list = [...merged];
  return list.length > limit ? list.slice(-limit) : list;
};

interface OrgSeenContextValue {
  markNoticesSeen: () => void;
  markRequestsSeen: () => void;
  unreadNoticeCount: number;
  unseenRequestCount: number;
}

const OrgSeenContext = createContext<OrgSeenContextValue>({
  markNoticesSeen: () => undefined,
  markRequestsSeen: () => undefined,
  unreadNoticeCount: 0,
  unseenRequestCount: 0,
});

export const OrgSeenProvider = ({
  children,
  data,
  storageScope,
}: {
  children: ReactNode;
  data?: Workspace;
  storageScope: string;
}) => {
  const requestsKey = `org-seen-requests:${storageScope}`;
  const noticesKey = `org-seen-notices:${storageScope}`;

  const [seenRequests, setSeenRequests] = useState<string[]>(() => readSeenIds(requestsKey));
  const [seenNotices, setSeenNotices] = useState<string[]>(() => readSeenIds(noticesKey));

  const currentRequestIds = useMemo(() => openManagerRequestIds(data), [data]);
  const currentNoticeIds = useMemo(
    () => (data ? data.notices.map((notice) => notice.id) : []),
    [data],
  );

  const unseenRequestCount = useMemo(
    () => unseenIds(currentRequestIds, seenRequests).length,
    [currentRequestIds, seenRequests],
  );
  const unreadNoticeCount = useMemo(
    () => unseenIds(currentNoticeIds, seenNotices).length,
    [currentNoticeIds, seenNotices],
  );

  const markRequestsSeen = useCallback(() => {
    if (currentRequestIds.length === 0) return;
    setSeenRequests((prev) => {
      if (unseenIds(currentRequestIds, prev).length === 0) return prev;
      const next = mergeSeenIds(prev, currentRequestIds);
      writeSeenIds(requestsKey, next);
      return next;
    });
  }, [currentRequestIds, requestsKey]);

  const markNoticesSeen = useCallback(() => {
    if (currentNoticeIds.length === 0) return;
    setSeenNotices((prev) => {
      if (unseenIds(currentNoticeIds, prev).length === 0) return prev;
      const next = mergeSeenIds(prev, currentNoticeIds);
      writeSeenIds(noticesKey, next);
      return next;
    });
  }, [currentNoticeIds, noticesKey]);

  const value = useMemo<OrgSeenContextValue>(
    () => ({
      markNoticesSeen,
      markRequestsSeen,
      unreadNoticeCount,
      unseenRequestCount,
    }),
    [markNoticesSeen, markRequestsSeen, unreadNoticeCount, unseenRequestCount],
  );

  return <OrgSeenContext value={value}>{children}</OrgSeenContext>;
};

export const useOrgSeen = () => use(OrgSeenContext);
