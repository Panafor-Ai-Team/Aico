// @vitest-environment node
import { expect, it } from 'vitest';

import { CheapVibeCodeApiError } from '@/server/services/managedProvider';

import { isFreezeReadFailure } from './reclaimErrors';

it.each([401, 403, 408, 429, 500])('refuses to estimate a refund after HTTP %i', (status) => {
  expect(isFreezeReadFailure(new CheapVibeCodeApiError(status, 'Read failed', null))).toBe(false);
  expect(isFreezeReadFailure({ gatewayCode: 'cheapvibecode_rejected', status })).toBe(false);
});
