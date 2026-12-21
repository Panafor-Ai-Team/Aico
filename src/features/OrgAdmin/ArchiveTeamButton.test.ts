import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { expect, it, vi } from 'vitest';

import { ArchiveTeamButton } from './ArchiveTeamButton';

const archive = vi.hoisted(() => vi.fn());
vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: { organization: { archiveTeam: { mutate: archive } } },
}));
vi.mock('@/business/client/resolveAicoErrorMessage', () => ({ toastAicoError: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('requires a new explicit destination after cancel and submits only the chosen IDs', async () => {
  const team = { id: 'source', name: 'Research' };
  const target = { id: 'target', name: 'Studio' };
  const onArchived = vi.fn(async () => {});
  const props = { orgId: 'org', team, teams: [team, target], onArchived };
  render(createElement(ArchiveTeamButton, props));
  const open = screen.getByRole('button', { name: 'org.archive' });
  fireEvent.click(open);
  const confirmation = () =>
    screen
      .getAllByRole<HTMLButtonElement>('button', { name: 'org.archive' })
      .find((b) => b !== open)!;
  await waitFor(() => expect(confirmation()?.disabled).toBe(true));
  const choose = async () => {
    const box = await screen.findByRole('combobox');
    fireEvent.mouseDown(box);
    const choice = await screen.findByText('Studio');
    expect(screen.queryByText('Research')).toBeNull();
    fireEvent.click(choice);
    await waitFor(() => expect(confirmation().disabled).toBe(false));
  };
  await choose();
  const cancel = screen.getByRole('button', { name: /cancel/i });
  fireEvent.click(cancel);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(archive).not.toHaveBeenCalled();
  fireEvent.click(open);
  await waitFor(() => expect(confirmation()?.disabled).toBe(true));
  await choose();
  fireEvent.click(confirmation());
  await waitFor(() => expect(onArchived).toHaveBeenCalledOnce());
  expect(archive).toHaveBeenCalledExactlyOnceWith({
    orgId: 'org',
    teamId: 'source',
    destinationTeamId: 'target',
  });
});
