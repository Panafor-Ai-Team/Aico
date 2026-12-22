import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { createElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { expect, it, vi } from 'vitest';

import english from '../../../locales/en-US/aico.json';
import enCommon from '../../../locales/en-US/common.json';
import persian from '../../../locales/fa-IR/aico.json';
import faCommon from '../../../locales/fa-IR/common.json';
import french from '../../../locales/fr-FR/aico.json';
import frCommon from '../../../locales/fr-FR/common.json';
import { ArchiveTeamButton } from './ArchiveTeamButton';

const archive = vi.hoisted(() => vi.fn());
vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: { organization: { archiveTeam: { mutate: archive } } },
}));
vi.mock('@/business/client/resolveAicoErrorMessage', () => ({ toastAicoError: vi.fn() }));
vi.unmock('react-i18next');

it.each([
  ['en-US', english, enCommon],
  ['fa-IR', persian, faCommon],
  ['fr-FR', french, frCommon],
] as const)(
  'requires a fresh destination after cancelling the %s archive dialog',
  async (lng, aico, common) => {
    archive.mockClear();
    const i18n = i18next.createInstance();
    await i18n.init({
      lng,
      resources: { [lng]: { aico, common } },
      keySeparator: false,
      fallbackLng: false,
    });
    const team = { id: 'source', name: 'Research' };
    const target = { id: 'target', name: 'Studio' };
    const onArchived = vi.fn(async () => {});
    const props = { orgId: 'org', team, teams: [team, target], onArchived };
    render(createElement(I18nextProvider, { i18n }, createElement(ArchiveTeamButton, props)));
    const open = screen.getByRole('button', { name: aico['org.archive'] });
    fireEvent.click(open);
    const confirmation = () =>
      screen
        .getAllByRole<HTMLButtonElement>('button', { name: aico['org.archive'] })
        .find((b) => b !== open)!;
    await waitFor(() => expect(confirmation()?.disabled).toBe(true));
    const choose = async () => {
      expect(screen.getByRole('button', { name: common.cancel })).toBeTruthy();
      expect(screen.getByRole('radiogroup', { name: aico['org.archiveDestination'] })).toBeTruthy();
      const choice = screen.getByRole('radio', { name: 'Studio' });
      expect(choice.getAttribute('aria-checked')).toBe('false');
      expect(screen.queryByRole('radio', { name: 'Research' })).toBeNull();
      fireEvent.click(choice);
      await waitFor(() => expect(confirmation().disabled).toBe(false));
    };
    await choose();
    const cancel = screen.getByRole('button', { name: common.cancel });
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
  },
);
