import { describe, expect, it } from 'vitest';

import { billingHistoryLimit, matchUsageCosts, readBillingUsageStatement } from './usageCosts';

const startedAt = Date.parse('2026-12-01T10:32:00Z');
const receipt: Parameters<typeof matchUsageCosts>[0][number] = {
  completedAt: startedAt + 3_000,
  dispatchedAt: startedAt,
  ledgerId: null,
  model: 'openrouter/auto',
  outputTokens: null,
  priced: null,
  receiptId: 'turn',
  resolvedModelId: null,
  totalTokens: 702,
};
const row = {
  completionTokens: 142,
  costEstimated: false,
  costMicroUsd: '8',
  createdAt: new Date(startedAt + 3_000).toISOString(),
  id: 'ledger',
  modelId: 'mimo-v2.6-pro',
  settlementStatus: 'shadow',
  totalTokens: 702,
};

describe('matching a measured billing amount to a local receipt', () => {
  it('uses metered shadow and synchronized rows, including a true zero', () => {
    expect(matchUsageCosts([receipt], readBillingUsageStatement([row]))).toEqual([
      { costMicroUsd: 8, ledgerId: 'ledger', receiptId: 'turn' },
    ]);
    expect(
      matchUsageCosts(
        [receipt],
        readBillingUsageStatement([
          { ...row, costMicroUsd: '0', settlementStatus: 'synchronized' },
        ]),
      ),
    ).toEqual([{ costMicroUsd: 0, ledgerId: 'ledger', receiptId: 'turn' }]);
  });

  it('rejects overlapping Auto rows, competing local receipts, and already assigned ledger rows', () => {
    const history = readBillingUsageStatement([row]);
    expect(
      matchUsageCosts(
        [receipt],
        readBillingUsageStatement([row, { ...row, id: 'other', totalTokens: 17 }]),
      ),
    ).toEqual([]);
    expect(
      matchUsageCosts([receipt, { ...receipt, receiptId: 'other', priced: 1 }], history),
    ).toEqual([]);
    expect(
      matchUsageCosts(
        [receipt, { ...receipt, receiptId: 'other', ledgerId: 'ledger', totalTokens: 17 }],
        history,
      ),
    ).toEqual([]);
  });

  it('rejects unmatched token counts, estimated holds, and rows outside the completion window', () => {
    for (const changed of [
      { costEstimated: true },
      { settlementStatus: 'pending' },
      { settlementStatus: 'estimated' },
      { totalTokens: 703 },
      { createdAt: new Date(startedAt + 15_000).toISOString() },
      { createdAt: new Date(startedAt - 3_000).toISOString() },
    ]) {
      expect(
        matchUsageCosts([receipt], readBillingUsageStatement([{ ...row, ...changed }])),
      ).toEqual([]);
    }
  });

  it('uses the resolved model and observed output count to distinguish nearby requests', () => {
    const resolved = { ...receipt, outputTokens: 142, resolvedModelId: 'mimo-v2.6-pro' };
    const different = { ...row, id: 'same-total', modelId: 'other-model' };
    expect(matchUsageCosts([resolved], readBillingUsageStatement([row, different]))).toEqual([
      { costMicroUsd: 8, ledgerId: 'ledger', receiptId: 'turn' },
    ]);
    expect(
      matchUsageCosts([resolved], readBillingUsageStatement([{ ...row, completionTokens: 143 }])),
    ).toEqual([]);
  });

  it('requires the whole window when the statement reached its row limit', () => {
    const newer = Array.from({ length: billingHistoryLimit - 1 }, (_, index) => ({
      ...row,
      createdAt: new Date(startedAt + 30_000 + index).toISOString(),
      id: `newer-${index}`,
    }));
    expect(matchUsageCosts([receipt], readBillingUsageStatement([...newer, row]))).toEqual([]);
    expect(
      matchUsageCosts(
        [receipt],
        readBillingUsageStatement([
          ...newer.slice(1),
          row,
          { ...row, createdAt: new Date(startedAt - 5_000).toISOString(), id: 'older' },
        ]),
      ),
    ).toEqual([{ costMicroUsd: 8, ledgerId: 'ledger', receiptId: 'turn' }]);
  });

  it('rejects duplicate row ids, invalid dates and amounts outside the safe integer range', () => {
    expect(() => readBillingUsageStatement([row, row])).toThrow('PANABOT_UNAVAILABLE');
    expect(() => readBillingUsageStatement([{ ...row, createdAt: 'unknown' }])).toThrow(
      'PANABOT_UNAVAILABLE',
    );
    expect(() =>
      readBillingUsageStatement([{ ...row, costMicroUsd: '99999999999999999999' }]),
    ).toThrow('PANABOT_UNAVAILABLE');
  });
});
