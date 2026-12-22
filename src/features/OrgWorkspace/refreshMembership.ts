import { mutate } from '@/libs/swr';

// Clear the actor's former membership before navigating. A rejoin can reuse the
// same member ID but must not briefly restore the prior generation's manager UI.
export const refreshMembership = async (orgId: string) => {
  await Promise.allSettled([
    mutate('aico-org-mine', undefined),
    mutate(
      (key) =>
        Array.isArray(key) &&
        (key[0] === 'org-workspace-membership' || (key[0] === 'org-workspace' && key[2] === orgId)),
      undefined,
    ),
  ]);
};
