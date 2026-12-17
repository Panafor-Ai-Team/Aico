import { describe, expect, it } from 'vitest';

import { resolveFxTopupPayload } from './FxTopupFields';

describe('resolveFxTopupPayload (QA M02)', () => {
  it('uses the USD amount when USD is the charge field', () => {
    expect(resolveFxTopupPayload({ amountUsd: 12.5 }, 'usd')).toEqual({ amountUsd: '12.500000' });
  });

  it('never falls back to a stale Toman value when the cleared USD box is the charge field', () => {
    expect(resolveFxTopupPayload({ amountToman: 500_000 }, 'usd')).toBeNull();
    expect(resolveFxTopupPayload({ amountToman: 500_000, amountUsd: 0 }, 'usd')).toBeNull();
  });

  it('uses the Toman amount when Toman is the charge field', () => {
    expect(resolveFxTopupPayload({ amountToman: 500_000, amountUsd: 9 }, 'toman')).toEqual({
      amountToman: 500_000,
    });
    expect(resolveFxTopupPayload({ amountUsd: 9 }, 'toman')).toBeNull();
  });
});
