import { render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { act, createElement, type ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { expect, it, vi } from 'vitest';

import english from '../../../locales/en-US/aico.json';
import persian from '../../../locales/fa-IR/aico.json';
import french from '../../../locales/fr-FR/aico.json';
import MemberHome from './MemberHome';

vi.unmock('react-i18next');

vi.mock('react-router', async () => {
  const { createElement } = await import('react');
  return {
    Link: ({ children, to }: { children?: ReactNode; to: string }) =>
      createElement('a', { href: to }, children),
    useParams: () => ({ orgId: 'org-id' }),
  };
});
vi.mock('@/features/Setting/SettingContainer', () => ({
  default: ({ children }: { children: unknown }) => children,
}));
vi.mock('@/features/AicoPanels', () => ({
  aicoPanelStyles: {},
  useAicoPanelContainerProps: () => ({}),
}));
vi.mock('@/store/user', () => ({ useUserStore: () => 'user' }));
vi.mock('@/store/user/selectors', () => ({ userProfileSelectors: {} }));
vi.mock('@/libs/trpc/client', () => ({ lambdaClient: {} }));
vi.mock('@/libs/swr', () => ({
  useClientDataSWR: (key: unknown) => {
    const state = {
      error: undefined,
      isLoading: false,
      isValidating: false,
      mutate: async () => undefined,
    };
    if (Array.isArray(key) && key[0] === 'org-home-assistants')
      return {
        ...state,
        data: {
          assigned: [
            {
              id: 'assistant-1',
              model: 'gpt-4o-mini',
              name: 'Sales writer',
              orgId: 'org-id',
              version: 1,
            },
          ],
          enabled: true,
          hasHistory: false,
        },
      };
    return {
      ...state,
      data: {
        orgName: 'Quota org',
        teamName: 'Studio',
        status: 'active',
        percent: 50,
        remainingPi: '20000020',
        remainingMicroUsd: '1000001',
        estimated: true,
      },
    };
  },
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
  const view = (unit: 'pi' | 'usd') =>
    createElement(I18nextProvider, { i18n }, createElement(MemberHome, { unit }));
  const { container, rerender } = render(view('pi'));
  expect(container.textContent).not.toContain('org.myQuota');
  await waitFor(() => expect(loaded).toBe(true));
  await act(async () => {
    load();
  });
  expect(await screen.findByText(messages['org.myQuota'])).toBeTruthy();
  expect(container.textContent).toContain('Studio');
  expect(screen.getByRole('link', { name: /Sales writer/ }).getAttribute('href')).toBe(
    '/org/org-id/assistants?assistantId=assistant-1',
  );
  expect(container.textContent).not.toContain('org.quota');
  expect(container.textContent).toContain('π');
  expect(container.textContent).not.toContain('$');
  rerender(view('usd'));
  expect(container.textContent).not.toContain('π');
  expect(container.textContent).toContain('≈ ');
  expect(container.textContent).toContain(
    new Intl.NumberFormat(lng, {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 6,
    }).format(1.000001),
  );
});
