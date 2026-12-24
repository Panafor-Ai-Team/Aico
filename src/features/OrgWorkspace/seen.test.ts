import { afterEach, describe, expect, it } from 'vitest';

import { mergeSeenIds, openManagerRequestIds, readSeenIds, unseenIds, writeSeenIds } from './seen';

const future = '2099-01-01T00:00:00.000Z';
const past = '2020-01-01T00:00:00.000Z';

describe('OrgWorkspace seen state helpers', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('tracks unseen IDs and clears them once marked seen, while surfacing new IDs', () => {
    const initial = ['req-1'];
    expect(unseenIds(initial, [])).toEqual(['req-1']);

    const seenAfterOpen = mergeSeenIds([], initial);
    expect(unseenIds(initial, seenAfterOpen)).toEqual([]);

    expect(unseenIds(['req-1', 'req-2'], seenAfterOpen)).toEqual(['req-2']);
  });

  it('persists seen IDs safely in localStorage and ignores corrupt entries', () => {
    const key = 'org-seen-requests:org-1:member-1';
    writeSeenIds(key, ['req-1', 'req-2']);
    expect(readSeenIds(key)).toEqual(['req-1', 'req-2']);

    localStorage.setItem(key, '{bad json');
    expect(readSeenIds(key)).toEqual([]);
  });

  it('selects only open reviewable requests for managers and excludes own requests for team admins', () => {
    const requests = [
      { expiresAt: future, id: 'open-member', orgMemberId: 'member-2', status: 'pending' },
      { expiresAt: future, id: 'open-self', orgMemberId: 'member-1', status: 'pending' },
      { expiresAt: past, id: 'expired', orgMemberId: 'member-2', status: 'pending' },
      { expiresAt: future, id: 'approved', orgMemberId: 'member-2', status: 'approved' },
    ] as Parameters<typeof openManagerRequestIds>[0]['requests'];

    expect(openManagerRequestIds({ id: 'member-1', manager: true, requests })).toEqual([
      'open-member',
      'open-self',
    ]);
    expect(openManagerRequestIds({ id: 'member-1', manager: false, requests })).toEqual([
      'open-member',
    ]);
  });
});
