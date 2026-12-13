import type { TrpcClient } from '../../api/client';

/** Resolve the saved payer before creating a topic. Never substitute a different wallet. */
export const generationBilling = async (client: TrpcClient) => {
  const wallet = await client.aicoBilling.getMyWallet.query();
  if (wallet.preferredBillingSource === 'personal') return { source: 'personal' } as const;
  const organizationId = wallet.preferredOrganizationId?.trim();
  if (wallet.preferredBillingSource === 'organization' && organizationId) {
    return { organizationId, source: 'organization' } as const;
  }
  throw new Error('Select a billing source in Settings before generating media.');
};
