import { describe, expect, it } from 'vitest';

import { statementCsv, statementRows } from './statement';

describe('organization statement', () => {
  it('exports exact wallet units using canonical amounts and signed changes', () => {
    const row = {
      id: 'entry',
      orgMemberId: 'member',
      description: null,
      type: 'allocate',
      createdAt: '2026-12-01',
      amountMicroUsd: '9007199254740993',
      walletChangeMicroUsd: '-9007199254740993',
      walletChangePi: '-3',
      amountUsd: 'stale',
      walletChangeUsd: 'stale',
    };
    expect(statementRows([row], 'usd')).toEqual([
      {
        id: 'entry',
        orgMemberId: 'member',
        description: null,
        type: 'allocate',
        createdAt: '2026-12-01',
        amountUsd: '9007199254.740993',
        walletChangeUsd: '-9007199254.740993',
      },
    ]);
    expect(statementRows([row], 'pi')).toEqual([
      {
        id: 'entry',
        orgMemberId: 'member',
        description: null,
        type: 'allocate',
        createdAt: '2026-12-01',
        amountPi: '180143985094819860',
        walletChangePi: '-180143985094819860',
      },
    ]);
  });

  it('formats UTF-8 BOM CSV and escapes commas, quotes, and newlines', () => {
    const csv = statementCsv(
      [
        {
          id: 'tx-1',
          orgMemberId: 'm-1',
          createdAt: '2026-12-01T10:00:00Z',
          type: 'allocate',
          description: 'شارژ "تیم فروش", دوره آذر',
          amountMicroUsd: '15000000',
          walletChangeMicroUsd: '-15000000',
        },
      ],
      'usd',
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('id,createdAt,type,description,orgMemberId,amountUsd,walletChangeUsd');
    expect(csv).toContain('"شارژ ""تیم فروش"", دوره آذر"');
    expect(csv).toContain(',15,-15');
  });
});
