import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useDesktopLocaleUpgrade } from './useDesktopLocaleUpgrade';

const { electron, globalState } = vi.hoisted(() => ({
  electron: {
    appState: { locale: 'auto' },
    isAppStateInit: true,
  },
  globalState: {
    isStatusInit: true,
    status: { language: undefined as string | undefined },
    switchLocale: vi.fn(),
  },
}));

vi.mock('@/store/electron', () => ({
  useElectronStore: (select: (s: typeof electron) => unknown) => select(electron),
}));
vi.mock('@/store/global', () => ({
  useGlobalStore: Object.assign(
    (select: (s: typeof globalState) => unknown) => select(globalState),
    {
      getState: () => globalState,
    },
  ),
}));

describe('desktop UI language upgrades', () => {
  beforeEach(() => {
    globalState.switchLocale.mockClear();
    globalState.status.language = undefined;
    globalState.isStatusInit = true;
    electron.appState.locale = 'auto';
  });

  it('changes an untouched legacy default to Persian only after renderer settings load', () => {
    globalState.isStatusInit = false;
    const view = renderHook(useDesktopLocaleUpgrade);
    expect(globalState.switchLocale).not.toHaveBeenCalled();
    globalState.isStatusInit = true;
    view.rerender();
    expect(globalState.switchLocale).toHaveBeenCalledWith('fa-IR');
  });

  it.each([
    ['auto', 'auto'],
    ['auto', 'en-US'],
    ['en-US', undefined],
  ])('keeps explicit choices (native %s, renderer %s)', (native, language) => {
    electron.appState.locale = native!;
    globalState.status.language = language;
    renderHook(useDesktopLocaleUpgrade);
    expect(globalState.switchLocale).not.toHaveBeenCalled();
  });
});
