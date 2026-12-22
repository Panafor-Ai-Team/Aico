import {
  CheapVibeCodeAmbiguousEditError,
  CheapVibeCodeApiError,
} from '@/server/services/managedProvider';

export const FROZEN_READ_NO_REMAINING =
  'managed key freeze returned no remaining; cannot settle the period';

export function isKeyGoneUpstream(error: unknown) {
  if (error instanceof CheapVibeCodeApiError) return error.status === 404;
  const { gatewayCode, status } = (error ?? {}) as { gatewayCode?: unknown; status?: unknown };
  return status === 404 && gatewayCode === 'cheapvibecode_rejected';
}

// A prior successful freeze is required by the caller. Only an explicit
// frozen-key response qualifies for the last-synced estimate. Never treat
// authentication, rate limiting, or a timeout as evidence of a frozen key.
export function isFreezeReadFailure(error: unknown) {
  if (error instanceof CheapVibeCodeAmbiguousEditError) return false;
  if (error instanceof Error && error.message === FROZEN_READ_NO_REMAINING) return true;
  if (isKeyGoneUpstream(error)) return true;
  if (error instanceof CheapVibeCodeApiError)
    return error.status === 400 && error.code === 'key_inactive';
  const { gatewayCode, status } = (error ?? {}) as { gatewayCode?: unknown; status?: unknown };
  return status === 400 && gatewayCode === 'cheapvibecode_rejected';
}
