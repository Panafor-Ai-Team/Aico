import { createContext, useCallback, useLayoutEffect, useMemo, useRef } from 'react';

import { isSameTabScope, resolveTabScope } from '@/features/Electron/titlebar/TabBar/scope';
import { useLocalStorageState } from '@/hooks/useLocalStorageState';
import { useElectronStore } from '@/store/electron';

import { isPanabotUrl } from './path';

export const PanabotNavigationContext = createContext({
  backToPanaChat: () => {},
  focused: false,
  setFocused: (_value: boolean) => {},
});

export function usePanabotNavigation() {
  const tab = useElectronStore((s) => s.tabs.find((item) => item.id === s.activeTabId));
  const previous = useRef<{ id: string; url: string } | null>(null);
  const active = isPanabotUrl(tab?.url);
  const [preferred, setFocused] = useLocalStorageState('panabot.focus', false);

  useLayoutEffect(() => {
    if (tab && !active) previous.current = { id: tab.id, url: tab.url };
  }, [active, tab]);

  const backToPanaChat = useCallback(() => {
    const origin = previous.current;
    const store = useElectronStore.getState();
    // PanaBot lives in the personal tab strip, even when opened from a workspace.
    if (origin && !isSameTabScope(store.activeTabScope, resolveTabScope(origin.url)))
      store.loadTabs(origin.url);

    const { activeTabScope, addTab, switchTab, tabs } = useElectronStore.getState();
    const target = tabs.find((item) => item.id === origin?.id && !isPanabotUrl(item.url));
    if (target) switchTab(target.id);
    else addTab(activeTabScope.type === 'workspace' ? `/${activeTabScope.slug}` : '/');
  }, []);

  return useMemo(
    () => ({ active, backToPanaChat, focused: active && preferred === true, setFocused }),
    [active, backToPanaChat, preferred, setFocused],
  );
}
