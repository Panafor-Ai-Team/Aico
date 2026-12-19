import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { App } from '@/core/App';
import type { Workspace } from '@/modules/panabot/runtime';
import type { PanabotScope } from '~common/panabot/contracts';

import PanabotBrowserCtr from '../PanabotBrowserCtr';

const guest = vi.hoisted(() => ({
  control: vi.fn(),
  hasReadableSelection: vi.fn(),
  selection: vi.fn(),
  close: vi.fn(),
  layout: vi.fn(),
  navigate: vi.fn(),
  state: vi.fn(),
}));
vi.mock('../PanabotCtr', () => ({ default: class PanabotCtr {} }));
vi.mock('electron', () => ({ app: { once: vi.fn() }, ipcMain: { handle: vi.fn() } }));
vi.mock('@/modules/panabot/browser/session', () => ({
  PanabotBrowserSession: class {
    id = 'native-window';
    close = guest.close;
    control = guest.control;
    hasReadableSelection = guest.hasReadableSelection;
    selection = guest.selection;
    layout = guest.layout;
    navigate = guest.navigate;
    state = guest.state;
  },
}));
const personal = { organizationId: null, ownerKey: 'owner' };
const organization = { organizationId: 'work', ownerKey: 'owner' };
const target = { botId: randomUUID(), scope: personal };
let archived: boolean;
let trusted: boolean;
let ctr: PanabotBrowserCtr;
let interrupt: (scope: PanabotScope) => void;
beforeEach(() => {
  vi.resetAllMocks();
  trusted = true;
  archived = false;
  guest.state.mockReturnValue({
    failed: false,
    id: 'native-window',
    loading: false,
    origin: 'https://site.test',
    owner: 'human',
  });
  const assertCaller = () => {
    if (!trusted) throw new Error('PANABOT_UNTRUSTED_CALLER');
  };
  const guard = {
    registerBrowserReader: vi.fn(),
    assertCaller,
    onWorkspaceInterrupted: (listener: typeof interrupt) => {
      interrupt = listener;
      return () => {};
    },
    withWorkspace: async (
      scope: PanabotScope,
      work: (workspace: Workspace, check: () => void) => unknown,
    ) => {
      assertCaller();
      return work(
        { repo: { getBot: () => ({ archived, id: target.botId }) }, scope } as unknown as Workspace,
        () => {},
      );
    },
  };
  ctr = new PanabotBrowserCtr({
    browserManager: { getMainWindow: () => ({ browserWindow: {} }) },
    getController: () => guard,
  } as unknown as App);
  ctr.afterAppReady();
});

describe('browser control boundaries', () => {
  it('reads a handed-off guest only in the same bot and workspace, and drops a late read after retake', async () => {
    await ctr.open({ ...target, url: 'https://site.test' });
    let handed = false;
    guest.hasReadableSelection.mockImplementation(() => handed);
    guest.control.mockImplementation((owner: string) => {
      handed = owner === 'assistant';
    });
    guest.selection.mockResolvedValue({
      origin: 'https://site.test',
      text: 'Selected fixture',
      token: 'private-token',
    });
    expect(ctr.hasReadableSelectionFor(personal, target.botId)).toBe(false);
    await ctr.control({ ...target, id: 'native-window', owner: 'assistant' });
    expect(ctr.hasReadableSelectionFor(personal, target.botId)).toBe(true);
    expect(ctr.hasReadableSelectionFor(organization, target.botId)).toBe(false);
    expect(ctr.hasReadableSelectionFor(personal, randomUUID())).toBe(false);
    await expect(ctr.readSelectedFor(personal, target.botId)).resolves.toEqual({
      origin: 'https://site.test',
      text: 'Selected fixture',
    });
    let resolve!: (value: { origin: string; text: string }) => void;
    guest.selection.mockReturnValueOnce(
      new Promise((finish) => {
        resolve = finish;
      }),
    );
    const waiting = ctr.readSelectedFor(personal, target.botId);
    await ctr.control({ ...target, id: 'native-window', owner: 'human' });
    resolve({ origin: 'https://site.test', text: 'Stale fixture' });
    await expect(waiting).rejects.toThrow('PANABOT_BROWSER_STALE');
  });
  it('closes a scope on lock/revoke, and refuses using a handle from another organization', async () => {
    await ctr.open({ ...target, url: 'https://site.test' });
    expect(guest.navigate).toHaveBeenCalledOnce();
    expect(await ctr.state({ ...target, scope: organization })).toBeNull();
    await expect(
      ctr.close({ ...target, id: 'native-window', scope: organization }),
    ).rejects.toThrow('PANABOT_BROWSER_CLOSED');
    interrupt(organization);
    expect(guest.close).not.toHaveBeenCalled();
    interrupt(personal);
    expect(guest.close).toHaveBeenCalledOnce();
    expect(await ctr.state(target)).toBeNull();
  });

  it('destroys the browser when its bot is archived and rejects calls from untrusted renderers', async () => {
    await ctr.open({ ...target, url: 'https://site.test' });
    archived = true;
    await expect(ctr.state(target)).rejects.toThrow('PANABOT_BROWSER_BOT');
    expect(guest.close).toHaveBeenCalledOnce();
    trusted = false;
    await expect(ctr.layout({ ...target, bounds: null, id: 'native-window' })).rejects.toThrow(
      'PANABOT_UNTRUSTED_CALLER',
    );
    await expect(ctr.open({ ...target, url: 'https://site.test' })).rejects.toThrow(
      'PANABOT_UNTRUSTED_CALLER',
    );
    expect(guest.navigate).toHaveBeenCalledOnce();
  });

  it('QA B06: evicts an idle finished session instead of blocking the ninth bot forever', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    try {
      const bots = Array.from({ length: 8 }, () => randomUUID());
      for (const botId of bots) {
        await ctr.open({ botId, scope: personal, url: 'https://site.test' });
      }
      // All eight are fresh: the ninth is refused, nothing is evictable.
      await expect(
        ctr.open({ botId: randomUUID(), scope: personal, url: 'https://site.test' }),
      ).rejects.toThrow('PANABOT_BROWSER_LIMIT');
      expect(guest.close).not.toHaveBeenCalled();

      // Once idle past the eviction window, the oldest session makes room.
      now.mockReturnValue(1_700_000_000_000 + 61_000);
      await ctr.open({ botId: randomUUID(), scope: personal, url: 'https://site.test' });
      expect(guest.close).toHaveBeenCalledOnce();
      expect(await ctr.state({ botId: bots[0], scope: personal })).toBeNull();
    } finally {
      now.mockRestore();
    }
  });
});
