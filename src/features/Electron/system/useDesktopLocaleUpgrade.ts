import { useEffect } from 'react';

import { DEFAULT_LANG } from '@/const/locale';
import { useElectronStore } from '@/store/electron';
import { useGlobalStore } from '@/store/global';

export const useDesktopLocaleUpgrade = () => {
  // Older installs persisted 'auto' as a native default. An actual choice
  // (including System Language) also has a renderer setting.
  const nativeAuto = useElectronStore((s) => s.isAppStateInit && s.appState.locale === 'auto');
  const statusReady = useGlobalStore((s) => s.isStatusInit);
  useEffect(() => {
    if (!nativeAuto || !statusReady) return;
    const { status, switchLocale } = useGlobalStore.getState();
    if (!status.language) switchLocale(DEFAULT_LANG);
  }, [nativeAuto, statusReady]);
};
