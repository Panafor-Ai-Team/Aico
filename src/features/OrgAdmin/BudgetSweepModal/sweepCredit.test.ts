import { render } from '@testing-library/react';
import i18next from 'i18next';
import { createElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { expect, it, vi } from 'vitest';

import english from '../../../../locales/en-US/aico.json';
import persian from '../../../../locales/fa-IR/aico.json';
import french from '../../../../locales/fr-FR/aico.json';
import chinese from '../../../../locales/zh-CN/aico.json';
import { SweepPreviewTable } from './SweepPreviewTable';
import { SweepResultTable } from './SweepResultTable';

vi.unmock('react-i18next');

const member = {
  email: null,
  memberId: 'member',
  publicCode: null,
  username: 'Alice',
};

it.each([
  ['en-US', english],
  ['fa-IR', persian],
  ['fr-FR', french],
  ['zh-CN', chinese],
] as const)('shows exact π amounts in the %s sweep preview and receipt', async (lng, aico) => {
  const i18n = i18next.createInstance();
  await i18n.init({ lng, resources: { [lng]: { aico } }, keySeparator: false, fallbackLng: false });
  const preview = createElement(SweepPreviewTable, {
    preview: {
      currentOrgBalanceMicroUsd: '9007199254740993',
      projectedOrgBalanceMicroUsd: '9007199254740994',
      totalReclaimMicroUsd: '1',
      memberCount: 1,
      skippedCount: 0,
      orgId: 'org',
      orgName: 'Team',
      rows: [
        {
          ...member,
          period: 'daily',
          estimateSource: 'wallet-only',
          periodAmountMicroUsd: '1000001',
          pendingPeriodAmountMicroUsd: '0',
          settledUsageMicroUsd: '1000000',
          reclaimMicroUsd: '1',
        },
      ],
    },
  });
  const receipt = createElement(SweepResultTable, {
    result: {
      batchId: 'batch',
      deferredCount: 0,
      reclaimedCount: 1,
      skippedCount: 0,
      orgBalanceMicroUsd: '9007199254740994',
      totalReclaimedMicroUsd: '1',
      rows: [{ ...member, status: 'reclaimed', reclaimedMicroUsd: '1' }],
    },
  });
  const table = render(createElement(I18nextProvider, { i18n }, preview));
  const text = () =>
    table.container.textContent?.replaceAll(/[\u2066-\u2069]/g, '').replaceAll(/\s/g, ' ');
  const amount = (tokens: bigint) => tokens.toLocaleString(lng).replaceAll(/\s/g, ' ') + ' π';
  for (const tokens of [20n, 20000000n, 20000020n, 180143985094819860n, 180143985094819880n])
    expect(text()).toContain(amount(tokens));
  expect(text()).not.toContain('$');
  table.rerender(createElement(I18nextProvider, { i18n }, receipt));
  expect(text()).toContain(amount(180143985094819880n));
  expect(text()?.split(amount(20n))).toHaveLength(3);
  expect(text()).not.toContain('$');
});
