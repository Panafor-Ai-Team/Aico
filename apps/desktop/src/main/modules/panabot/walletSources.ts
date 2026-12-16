import { walletTokensFromMicroUsd } from '@lobechat/business-const';
import { z } from 'zod';

/** Use billed microdollars for both current and legacy wallet responses. */
export const walletSources = z.object({
  sources: z.array(
    z
      .object({
        hasManagedKey: z.boolean().optional(),
        isActive: z.boolean().optional(),
        organizationId: z.string().optional(),
        remainingMicroUsd: z.string(),
        source: z.string(),
        usageKnown: z.boolean().optional(),
      })
      .transform((source) => ({
        ...source,
        remainingPi: /^\d+$/u.test(source.remainingMicroUsd)
          ? walletTokensFromMicroUsd(source.remainingMicroUsd)
          : undefined,
      })),
  ),
  trialActive: z.boolean().optional(),
});
