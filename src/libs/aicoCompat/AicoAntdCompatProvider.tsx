'use client';

import { App, ConfigProvider as AntdConfigProvider, theme as antdTheme } from 'antd';
import { ThemeProvider as AntdStyleThemeProvider } from 'antd-style';
import { memo, type PropsWithChildren, useEffect, useState } from 'react';

import AntdStaticMethods from '@/components/AntdStaticMethods';
import { useIsDark } from '@/hooks/useIsDark';
import { useLocaleThemeFont } from '@/hooks/useLocaleThemeFont';
import { useGlobalStore } from '@/store/global';
import { systemStatusSelectors } from '@/store/global/selectors';
import { getDocumentDirection } from '@/utils/client/applyDocumentDirection';
import { getAntdLocale } from '@/utils/locale';

/**
 * Stage 1 Compatibility Shim #1:
 * Provides Ant Design `ConfigProvider`, `App`, `<AntdStaticMethods />`, and `antd-style`
 * `ThemeProvider` synced to LobeHub v6 dark/light theme and RTL direction around standalone
 * Aico routes (`/wallet`, `/org`, `/admin`, `ControlPlaneShell`) until Stage 2 migrates them
 * to native `@lobehub/ui v6` + `StyleX`.
 */
export const AicoAntdCompatProvider = memo<PropsWithChildren>(({ children }) => {
  const isDark = useIsDark();
  const language = useGlobalStore(systemStatusSelectors.language);
  const direction = getDocumentDirection(language);
  const { fontFamily } = useLocaleThemeFont({ language });
  const [antdLocale, setAntdLocale] = useState<any>();

  useEffect(() => {
    let active = true;
    void getAntdLocale(language)
      .then((locale) => {
        if (active) setAntdLocale(locale);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [language]);

  const appearance = isDark ? 'dark' : 'light';

  return (
    <AntdStyleThemeProvider
      appearance={appearance}
      defaultAppearance={appearance}
      defaultThemeMode={appearance}
      theme={{
        algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: { fontFamily },
      }}
    >
      <AntdConfigProvider
        direction={direction}
        locale={antdLocale}
        theme={{
          algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
          token: { fontFamily },
        }}
      >
        <App style={{ height: '100%' }}>
          <AntdStaticMethods />
          {children}
        </App>
      </AntdConfigProvider>
    </AntdStyleThemeProvider>
  );
});

AicoAntdCompatProvider.displayName = 'AicoAntdCompatProvider';

export default AicoAntdCompatProvider;
