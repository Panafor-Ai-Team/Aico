'use client';

import '@lobehub/ui/theme.css';
import '@lobehub/ui/global.css';
import '@lobehub/ui/style.css';
import '@/styles/global.css';

import { type NeutralColors, type PrimaryColors } from '@lobehub/ui';
import { ConfigProvider, FontLoader, setLobeTheme } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import { MotionConfig } from 'motion/react';
import * as m from 'motion/react-m';
import { type ReactNode } from 'react';
import { memo, useEffect, useMemo } from 'react';

import Link from '@/components/Link';
import { LOBE_THEME_NEUTRAL_COLOR, LOBE_THEME_PRIMARY_COLOR } from '@/const/theme';
import { useLocaleThemeFont } from '@/hooks/useLocaleThemeFont';
import { useUILocale } from '@/hooks/useUILocale';
import Image from '@/libs/next/Image';
import { useGlobalStore } from '@/store/global';
import { systemStatusSelectors } from '@/store/global/selectors';
import { useUserStore } from '@/store/user';
import { preferenceSelectors, userGeneralSettingsSelectors } from '@/store/user/selectors';
import { resolveEffectiveDensity } from '@/styles/density';
import { compactDensityTheme } from '@/styles/densityTheme';
import { sx } from '@/styles/sx';
import { applyDocumentDirection } from '@/utils/client/applyDocumentDirection';
import { setCookie } from '@/utils/client/cookie';
import { resolveLang } from '@/utils/client/switchLang';

import { resolveFontFamilyOverride } from './fontFamilyOverride';

const styles = stylex.create({
  app: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    height: '100%',
    minHeight: '100dvh',
    maxHeight: '100dvh',
    overflow: { 'default': null, '@media (min-device-width: 576px)': 'hidden' },
  },
});

export interface AppThemeProps {
  children?: ReactNode;
  customFontFamily?: string;
  customFontURL?: string;
  defaultNeutralColor?: NeutralColors;
  defaultPrimaryColor?: PrimaryColors;
  // Retained for API compat; external CDN proxy is permanently disabled.
  globalCDN?: boolean;
}

const AppTheme = memo<AppThemeProps>(
  ({ children, defaultPrimaryColor, defaultNeutralColor, customFontURL, customFontFamily }) => {
    const language = useGlobalStore(systemStatusSelectors.language);
    const { primaryFontFamily: localePrimaryFontFamily, fontURL } = useLocaleThemeFont({
      customFontFamily,
      customFontURL,
      language,
    });
    const [primaryColor, neutralColor, fontAntialiasing, interfaceDensity, animationMode] =
      useUserStore((s) => [
        userGeneralSettingsSelectors.primaryColor(s),
        userGeneralSettingsSelectors.neutralColor(s),
        userGeneralSettingsSelectors.fontAntialiasing(s),
        userGeneralSettingsSelectors.interfaceDensity(s),
        userGeneralSettingsSelectors.animationMode(s),
      ]);
    const [userFontFamily, userFontFamilyCode] = useUserStore((s) => [
      preferenceSelectors.fontFamily(s),
      preferenceSelectors.terminalFontFamily(s),
    ]);
    const { fontFamily, fontFamilyCode } = useMemo(
      () =>
        resolveFontFamilyOverride({
          customFontFamily: localePrimaryFontFamily ?? customFontFamily,
          locale: resolveLang(language),
          userFontFamily,
          userFontFamilyCode,
        }),
      [customFontFamily, language, localePrimaryFontFamily, userFontFamily, userFontFamilyCode],
    );
    const ui = useUILocale(language);

    useEffect(() => {
      applyDocumentDirection(language);
    }, [language]);

    useEffect(() => {
      setCookie(LOBE_THEME_PRIMARY_COLOR, primaryColor);
    }, [primaryColor]);

    useEffect(() => {
      setLobeTheme({
        neutralColor: neutralColor ?? defaultNeutralColor,
        primaryColor: primaryColor ?? defaultPrimaryColor,
      });
    }, [primaryColor, neutralColor, defaultPrimaryColor, defaultNeutralColor]);

    useEffect(() => {
      const { style } = document.documentElement;
      if (fontFamily) style.setProperty('--lobe-font-family', fontFamily);
      else style.removeProperty('--lobe-font-family');
      if (fontFamilyCode) style.setProperty('--lobe-font-family-code', fontFamilyCode);
      else style.removeProperty('--lobe-font-family-code');
    }, [fontFamily, fontFamilyCode]);

    useEffect(() => {
      setCookie(LOBE_THEME_NEUTRAL_COLOR, neutralColor);
    }, [neutralColor]);

    useEffect(() => {
      if (fontAntialiasing) delete document.documentElement.dataset.fontAntialiasing;
      else document.documentElement.dataset.fontAntialiasing = 'off';
    }, [fontAntialiasing]);

    useEffect(() => {
      const root = document.documentElement;
      const mode = animationMode ?? 'agile';
      root.dataset.animationMode = mode;

      if (mode === 'disabled') {
        root.style.setProperty('--lobe-motion-duration-fast', '0s');
        root.style.setProperty('--lobe-motion-duration-mid', '0s');
        root.style.setProperty('--lobe-motion-duration-slow', '0s');
      } else if (mode === 'elegant') {
        root.style.setProperty('--lobe-motion-duration-fast', '0.16s');
        root.style.setProperty('--lobe-motion-duration-mid', '0.32s');
        root.style.setProperty('--lobe-motion-duration-slow', '0.48s');
      } else {
        root.style.removeProperty('--lobe-motion-duration-fast');
        root.style.removeProperty('--lobe-motion-duration-mid');
        root.style.removeProperty('--lobe-motion-duration-slow');
      }
    }, [animationMode]);

    useEffect(() => {
      const effectiveDensity = resolveEffectiveDensity(interfaceDensity);
      document.documentElement.dataset.density = effectiveDensity;
      if (effectiveDensity !== 'compact') return;
      const classes =
        stylex.props(compactDensityTheme).className?.split(/\s+/).filter(Boolean) ?? [];
      if (classes.length === 0) return;
      document.documentElement.classList.add(...classes);
      return () => document.documentElement.classList.remove(...classes);
    }, [interfaceDensity]);

    return (
      <MotionConfig reducedMotion={animationMode === 'disabled' ? 'always' : 'user'}>
        <ConfigProvider
          {...ui}
          enableCustomFonts={false}
          motion={m}
          config={{
            aAs: Link,
            imgAs: Image,
            imgUnoptimized: true,
            // Self-hosted fonts only: 'unpkg'/npmmirror are unreachable from Iran.
            proxy: undefined,
          }}
        >
          <div {...sx(styles.app)}>
            {!!fontURL && <FontLoader url={fontURL} />}
            {children}
          </div>
        </ConfigProvider>
      </MotionConfig>
    );
  },
);

export default AppTheme;
