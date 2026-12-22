import { render, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import { expect, it, vi } from 'vitest';

import { BillingSourceAmount, remainingLabel } from './BillingSourceAmount';
import type { AicoOrganizationBillingSource, AicoPersonalBillingSource } from './types';
import { useBillingSourceUnit } from './useBillingSourceUnit';

const { actor, getMine, swr } = vi.hoisted(() => ({
  actor: vi.fn(() => 'viewer'),
  getMine: vi.fn(),
  swr: vi.fn(),
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en-US' } }) }));
vi.mock('@/store/user', () => ({ useUserStore: actor }));
vi.mock('@/store/user/selectors', () => ({ userProfileSelectors: {} }));
vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: { organization: { getMine: { query: getMine } } },
}));
vi.mock('@/libs/swr', () => ({ useClientDataSWR: swr }));

const org: AicoOrganizationBillingSource = {
  budgetAllocated: true,
  hasManagedKey: true,
  isActive: true,
  organizationId: 'org1',
  organizationName: 'Team',
  remainingEstimated: true,
  remainingMicroUsd: '1000001',
  remainingPi: '20000020',
  remainingUsd: '1.000001',
  renewalBlocked: false,
  source: 'organization',
};
const personal: AicoPersonalBillingSource = {
  ...org,
  source: 'personal',
  remainingToman: '0',
  usageKnown: true,
};

it('looks up memberships only when needed and scopes revalidation to the viewer', () => {
  swr.mockReturnValue({});
  const { result } = renderHook(() => useBillingSourceUnit([personal]));
  expect(result.current(personal)).toBe('pi');
  expect(swr.mock.lastCall?.[0]).toBeNull();
  const { rerender } = renderHook(() => useBillingSourceUnit([org]));
  expect(swr).toHaveBeenLastCalledWith(
    ['org-workspace-membership', 'viewer', undefined],
    expect.any(Function),
    expect.objectContaining({
      keepPreviousData: false,
      refreshInterval: 30000,
      revalidateOnFocus: true,
    }),
  );
  swr.mock.lastCall?.[1]();
  expect(getMine).toHaveBeenCalledOnce();
  actor.mockReturnValueOnce('other');
  rerender();
  expect(swr.mock.lastCall?.[0]).toEqual(['org-workspace-membership', 'other', undefined]);
});

it('updates visible and accessible units on role change without trusting cached billing data', () => {
  const cached = { ...org, myRole: 'owner' };
  const other = { ...org, organizationId: 'org2' };
  const data = [
    { id: 'org1', myRole: 'admin' },
    { id: 'org2', myRole: 'member' },
  ];
  swr.mockReturnValue({ data });
  const { result, rerender: refresh } = renderHook(() =>
    useBillingSourceUnit([cached, other, personal]),
  );
  const label = () => remainingLabel(cached, 'en-US', result.current(cached));
  const view = () =>
    createElement(BillingSourceAmount, { source: cached, unit: result.current(cached) });
  const { container, rerender, queryByAltText } = render(view());
  expect(result.current(personal)).toBe('pi');
  expect(result.current(other)).toBe('pi');
  expect(label()).toBe('≈ $1.000001');
  expect(container.textContent).toBe(label());
  expect(queryByAltText('π')).toBeNull();

  swr.mockReturnValue({ data: [{ id: 'org1', myRole: 'member' }] });
  refresh();
  rerender(view());
  expect(label()).toBe('≈ 20M π');
  expect(container.textContent).toBe('≈ 20M');
  expect(queryByAltText('π')).toBeTruthy();

  for (const state of [
    { data: [] },
    { data, error: new Error('Membership check failed') },
    { data, isLoading: true },
  ]) {
    swr.mockReturnValue(state);
    refresh();
    rerender(view());
    expect(label()).toBe('—');
    expect(container.textContent).toBe(label());
    expect(queryByAltText('π')).toBeNull();
    expect(result.current(personal)).toBe('pi');
  }
});
