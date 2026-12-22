import { render } from '@testing-library/react';
import i18next from 'i18next';
import { createElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { expect, it, vi } from 'vitest';

import english from '../../../locales/en-US/aico.json';
import persian from '../../../locales/fa-IR/aico.json';
import french from '../../../locales/fr-FR/aico.json';
import { OrgDashboardStats } from './OrgDashboardStats';

vi.unmock('react-i18next');

it.each([
  ['en-US', english],
  ['fa-IR', persian],
  ['fr-FR', french],
] as const)('keeps %s legacy dashboard statistics in the selected unit', async (lng, aico) => {
  const i18n = i18next.createInstance();
  await i18n.init({ lng, resources: { [lng]: { aico } }, keySeparator: false, fallbackLng: false });
  const dashboard = {
    allocatedMicroUsd: '1234567890',
    memberCount: 5,
    settledUsageMicroUsd: '1',
    unallocatedMicroUsd: '-1000001',
  };
  const view = (unit: 'pi' | 'usd') =>
    createElement(I18nextProvider, { i18n }, createElement(OrgDashboardStats, { dashboard, unit }));
  const { container, rerender } = render(view('usd'));
  const usd = new Intl.NumberFormat(lng, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 6,
  });
  for (const amount of [1234.56789, 0.000001, -1.000001])
    expect(container.textContent).toContain(usd.format(amount));
  expect(container.textContent).not.toContain('π');
  rerender(view('pi'));
  expect(container.textContent).not.toContain('$');
  expect(container.textContent?.split('π')).toHaveLength(4);
});
