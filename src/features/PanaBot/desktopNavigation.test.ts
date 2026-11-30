import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useElectronStore } from '@/store/electron';
import { initialState } from '@/store/electron/initialState';

import { usePanabotNavigation } from './desktopNavigation';
import { PANABOT_PATH } from './path';

const store = useElectronStore.getState;

describe('PanaBot desktop navigation', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useElectronStore.setState({ ...initialState, activeTabId: null, tabs: [] });
  });

  afterEach(() => {
    window.localStorage.clear();
    useElectronStore.setState(initialState);
  });

  it('returns to personal home after a direct launch with no previous tab', () => {
    store().addTab(PANABOT_PATH + '/?view=agents#chat');
    const { result } = renderHook(usePanabotNavigation);

    expect(result.current.active).toBe(true);
    act(() => result.current.backToPanaChat());
    expect(store().getActiveTab()?.url).toBe('/');
    expect(result.current.active).toBe(false);
  });

  it('returns to the exact originating tab in its workspace', () => {
    const url = '/acme/agent/example';
    store().addTab(url);
    const origin = store().addNewTab(url);
    const { result } = renderHook(usePanabotNavigation);

    act(() => {
      store().addTab(PANABOT_PATH);
    });
    expect(store().activeTabScope).toEqual({ type: 'personal' });
    act(() => result.current.backToPanaChat());
    expect(store().activeTabId).toBe(origin);
    expect(store().activeTabScope).toEqual({ slug: 'acme', type: 'workspace' });
  });

  it('falls back to home when the originating conversation was closed', () => {
    const origin = store().addTab('/agent/example');
    const { result } = renderHook(usePanabotNavigation);
    act(() => {
      store().addTab(PANABOT_PATH);
    });
    act(() => store().removeTab(origin));

    act(() => result.current.backToPanaChat());
    expect(store().getActiveTab()?.url).toBe('/');
    expect(store().tabs.map((tab) => tab.id)).not.toContain(origin);
  });
});
