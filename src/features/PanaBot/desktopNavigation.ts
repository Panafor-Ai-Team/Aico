import { createContext, useCallback, useLayoutEffect, useMemo, useRef } from 'react';

import { isSameTabScope, resolveTabScope } from '@/features/Electron/titlebar/TabBar/scope';
import { useElectronStore } from '@/store/electron';
import { useUserStore } from '@/store/user';

import type { WorkspaceResume } from '../../../apps/desktop/panabot-openbot/contract';
import { isPanabotUrl } from './path';

interface SessionMemory {
  preferredWallets: Map<string, string | null>;
  workspaces: Map<string, WorkspaceResume>;
}

export const PanabotNavigationContext = createContext<{
  active: boolean;
  backToPanaChat: () => void;
  memory?: SessionMemory;
}>({
  active: false,
  backToPanaChat: () => {},
});

export function usePanabotNavigation() {
  const tab = useElectronStore((s) => s.tabs.find((item) => item.id === s.activeTabId));
  const identity = useUserStore((s) => (s.isSignedIn ? (s.user?.id ?? 'signed-in') : null));
  const memory = useMemo<SessionMemory | undefined>(
    () => (identity ? { preferredWallets: new Map(), workspaces: new Map() } : undefined),
    [identity],
  );
  const previous = useRef<{ id: string; url: string } | null>(null);
  const active = isPanabotUrl(tab?.url);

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

  return useMemo(() => ({ active, backToPanaChat, memory }), [active, backToPanaChat, memory]);
}
