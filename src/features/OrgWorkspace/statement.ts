import {
  type CreditUnit,
  usdFromMicroUsd,
  walletTokensFromMicroUsd,
} from '@lobechat/business-const';

type Entry = {
  id: string;
  orgMemberId: string | null;
  createdAt: string;
  description: string | null;
  type: string;
  amountMicroUsd: string;
  walletChangeMicroUsd: string;
};

// Export only the visible statement's fields in wallet units. The stored
// amount and the signed movement of the organization wallet can differ.
export const statementRows = (rows: Entry[], unit: CreditUnit) =>
  rows.map((row) => ({
    id: row.id,
    orgMemberId: row.orgMemberId,
    createdAt: row.createdAt,
    description: row.description,
    type: row.type,
    ...(unit === 'usd'
      ? {
          amountUsd: usdFromMicroUsd(row.amountMicroUsd),
          walletChangeUsd: usdFromMicroUsd(row.walletChangeMicroUsd),
        }
      : {
          amountPi: walletTokensFromMicroUsd(row.amountMicroUsd),
          walletChangePi: walletTokensFromMicroUsd(row.walletChangeMicroUsd),
        }),
  }));
