import { render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { act, createElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { expect, it, vi } from 'vitest';

import english from '../../../locales/en-US/aico.json';
import persian from '../../../locales/fa-IR/aico.json';
import french from '../../../locales/fr-FR/aico.json';
import MemberHome from './MemberHome';

vi.unmock('react-i18next');

vi.mock('react-router', () => ({ useParams: () => ({ orgId: 'org-id' }) }));
vi.mock('@/features/Setting/SettingContainer', () => ({
  default: ({ children }: { children: unknown }) => children,
}));
vi.mock('@/features/AicoPanels', () => ({
  aicoPanelStyles: {},
  useAicoPanelContainerProps: () => ({}),
}));
vi.mock('@/features/AicoBilling/PiTokenIcon', () => ({ PiAmount: () => null }));
vi.mock('@/store/user', () => ({ useUserStore: () => 'user' }));
vi.mock('@/store/user/selectors', () => ({ userProfileSelectors: {} }));
vi.mock('@/libs/trpc/client', () => ({ lambdaClient: {} }));
vi.mock('@/libs/swr', () => ({
  useClientDataSWR: () => ({
    data: {
      orgName: 'Quota org',
      teamName: 'Studio',
      status: 'active',
      percent: 50,
      remainingPi: '10',
    },
  }),
}));

it.each([
  ['en-US', english],
  ['fa-IR', persian],
  ['fr-FR', french],
] as const)('does not expose translation keys while %s is loading', async (lng, messages) => {
  const i18n = i18next.createInstance();
  let loaded = false;
  const load = vi.fn<() => void>();
  await i18n
    .use({
      type: 'backend',
      init: () => {},
      read: (
        _lang: string,
        _ns: string,
        done: (error: null, resources: typeof messages) => void,
      ) => {
        load.mockImplementation(() => done(null, messages));
        loaded = true;
      },
    })
    .init({
      ns: [],
      lng,
      fallbackLng: false,
      load: 'currentOnly',
      keySeparator: false,
      react: { useSuspense: false },
    });
  const { container } = render(createElement(I18nextProvider, { i18n }, createElement(MemberHome)));
  expect(container.textContent).not.toContain('org.myQuota');
  await waitFor(() => expect(loaded).toBe(true));
  await act(async () => {
    load();
  });
  expect(await screen.findByText(messages['org.myQuota'])).toBeTruthy();
  expect(container.textContent).toContain('Studio');
  expect(container.textContent).not.toContain('org.quota');
});
