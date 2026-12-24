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

const escapeCsvCell = (value: string) =>
  /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

/** RFC-4180 UTF-8 CSV with BOM so spreadsheet apps open Persian text cleanly. */
export const statementCsv = (rows: Entry[], unit: CreditUnit) => {
  const amountCol = unit === 'usd' ? 'amountUsd' : 'amountPi';
  const changeCol = unit === 'usd' ? 'walletChangeUsd' : 'walletChangePi';
  const header = ['id', 'createdAt', 'type', 'description', 'orgMemberId', amountCol, changeCol];
  const lines = [
    header,
    ...rows.map((row) => [
      row.id,
      row.createdAt,
      row.type,
      row.description ?? '',
      row.orgMemberId ?? '',
      unit === 'usd'
        ? usdFromMicroUsd(row.amountMicroUsd)
        : walletTokensFromMicroUsd(row.amountMicroUsd),
      unit === 'usd'
        ? usdFromMicroUsd(row.walletChangeMicroUsd)
        : walletTokensFromMicroUsd(row.walletChangeMicroUsd),
    ]),
  ];
  return `\uFEFF${lines.map((line) => line.map(escapeCsvCell).join(',')).join('\r\n')}`;
};
