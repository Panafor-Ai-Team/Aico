import { creditUnit, WALLET_TOKENS_PER_MICRO_USD } from '@lobechat/business-const';

import { formatPiAmount } from '@/features/AicoBilling/piToken';
import { formatCredit } from '@/features/OrgWorkspace/policy';

import type { WorkspaceWallet } from '../../../../apps/desktop/panabot-openbot/contract';
import type {
  PanabotWalletBalance,
  PanabotWalletCharge,
} from '../../../../apps/desktop/src/common/panabot/contracts';

// The bridge always carries canonical π. Apply a pending debit only if it
// lowers the observed balance and keep the confirmed integer exact for USD.
export const workspaceWallets = (
  wallets: WorkspaceWallet[],
  balances: PanabotWalletBalance[] | undefined,
  pending: ReadonlyMap<string | null, Partial<PanabotWalletCharge>>,
  memberships: { id: string; myRole: string }[] | undefined,
  locale: string,
): WorkspaceWallet[] => {
  const byOrganization = new Map(balances?.map((balance) => [balance.organizationId, balance]));
  const roles = new Map(memberships?.map((org) => [org.id, org.myRole]));
  return wallets.map(({ label, organizationId }) => {
    const entry = { label, organizationId };
    const role = organizationId === null ? undefined : roles.get(organizationId);
    if (organizationId !== null && !role) return entry;
    const unit = creditUnit(role);
    const balance = byOrganization.get(organizationId);
    const change = pending.get(organizationId);
    const estimate = change?.estimatedRemainingPi;
    let tokens =
      balance && /^\d+$/.test(balance.remainingPi) ? BigInt(balance.remainingPi) : undefined;
    if (estimate !== undefined) {
      if (!Number.isSafeInteger(estimate) || estimate < 0) return entry;
      if (tokens === undefined || BigInt(estimate) < tokens) tokens = BigInt(estimate);
    }
    if (tokens === undefined) return entry;
    const step = BigInt(WALLET_TOKENS_PER_MICRO_USD);
    if (unit === 'usd' && tokens % step !== 0n) return entry;
    const amount =
      unit === 'usd'
        ? formatCredit((tokens / step).toString(), locale, unit)
        : formatPiAmount(tokens.toString());
    return {
      ...entry,
      balance: { amount, stale: balance?.stale ?? false, unit, updating: !!change },
    };
  });
};
