import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { WorkspaceProps } from '@/features/OrgWorkspace/types';

import { useManagerProposal } from './useManagerProposal';

const mocks = vi.hoisted(() => ({ create: vi.fn(), preview: vi.fn(), apply: vi.fn() }));
vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: {
    organization: {
      createTeam: { mutate: mocks.create },
      previewWorkspaceEdit: { mutate: mocks.preview },
      applyWorkspaceEdit: { mutate: mocks.apply },
    },
  },
}));
vi.mock('@/features/OrgAdmin/BudgetSweepModal', () => ({ createBudgetSweepModal: vi.fn() }));
vi.mock('@/features/OrgAdmin/InviteLinkModal', () => ({ presentInviteLink: vi.fn() }));
vi.mock('@/business/client/resolveAicoErrorMessage', () => ({ toastAicoError: vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));
const workspace = {
  orgId: 'org',
  orgName: 'Test',
  data: { teams: [], members: [], requests: [], id: 'user' },
} as unknown as WorkspaceProps;

it('never runs changes on render, cancellation, or cross-organization input', async () => {
  const onDone = vi.fn();
  const { result } = renderHook(() =>
    useManagerProposal({
      action: { name: 'createTeam', input: { orgId: 'foreign', name: 'Sales' } },
      workspace,
      onDone,
    }),
  );
  await act(result.current.apply);
  act(result.current.cancel);
  expect(onDone).toHaveBeenCalledWith(false);
  expect(mocks.create).not.toHaveBeenCalled();
});
it('previews the edit before applying the same parameters with a server receipt', async () => {
  const input = { orgId: 'org', memberIds: ['m'], period: 'monthly', amount: 5000000 };
  const onDone = vi.fn();
  mocks.preview.mockResolvedValue({ preview: 'receipt', walletDelta: -5000000 });
  const { result } = renderHook(() =>
    useManagerProposal({ action: { name: 'applyWorkspaceEdit', input }, workspace, onDone }),
  );
  await act(result.current.apply);
  expect(mocks.preview).toHaveBeenCalledWith(input);
  expect(mocks.apply).not.toHaveBeenCalled();
  await act(result.current.apply);
  expect(onDone).toHaveBeenCalledWith(true);
  expect(mocks.apply).toHaveBeenCalledWith(
    expect.objectContaining({ ...input, preview: 'receipt' }),
  );
});
