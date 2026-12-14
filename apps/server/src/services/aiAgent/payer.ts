import { TRPCError } from '@trpc/server';

import { AicoBillingModel } from '@/database/models/aicoBilling';
import type { LobeChatDatabase } from '@/database/type';
import type { AicoBillingContext } from '@/server/services/aico/billingContext';
import { parseAicoBillingContext } from '@/server/services/aico/billingContext';
import { resolvePreferredGenerationBilling } from '@/server/services/aico/generationBilling';

export const snapshotPayer = (db: LobeChatDatabase, userId: string) => {
  const wallets = new AicoBillingModel(db);
  return resolvePreferredGenerationBilling(
    async (id) => (await wallets.getUserWallet(id)) ?? null,
    userId,
  );
};

export const samePayer = (left?: AicoBillingContext, right?: AicoBillingContext) =>
  left?.source === right?.source &&
  (left?.source !== 'organization' ||
    (right?.source === 'organization' && left.organizationId === right.organizationId));

export const checkedPayerSnapshot = async (
  db: LobeChatDatabase,
  userId: string,
  expected?: AicoBillingContext,
) => {
  const actual = await snapshotPayer(db, userId);
  if (expected && !samePayer(expected, actual))
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'BILLING_SOURCE_CHANGED' });
  return actual;
};

export const parentPayer = (config: unknown) => {
  if (!config || typeof config !== 'object' || !('aicoBilling' in config)) return;
  return parseAicoBillingContext(config.aicoBilling);
};
