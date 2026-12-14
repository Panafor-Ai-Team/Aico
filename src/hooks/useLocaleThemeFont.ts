import { useTheme } from '@lobehub/ui';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { resolveUILocale } from '@/libs/getUILocaleAndResources.utils';
import {
  getLocaleFontConfig,
  mergeThemeFontFamily,
  PERSIAN_FONT_URL,
} from '@/utils/client/localeFont';

export interface UseLocaleThemeFontOptions {
  customFontFamily?: string;
  customFontURL?: string;
  /** When set, used instead of i18n/document locale (e.g. global store language with `'auto'`). */
  language?: string;
}

export interface LocaleThemeFontResult {
  fontFamily: string | undefined;
  fontURL: string | undefined;
  primaryFontFamily: string | undefined;
}

export const useLocaleThemeFont = (
  options: UseLocaleThemeFontOptions = {},
): LocaleThemeFontResult => {
  const { customFontFamily, customFontURL, language } = options;
  const antdTheme = useTheme();
  const { i18n } = useTranslation();

  const resolvedLocale = useMemo(() => {
    if (language !== undefined) {
      return resolveUILocale(language).normalizedLocale;
    }

    const lang =
      i18n.resolvedLanguage ||
      i18n.language ||
      (typeof document !== 'undefined' ? document.documentElement.lang : undefined);

    return resolveUILocale(lang || 'auto').normalizedLocale;
  }, [i18n.language, i18n.resolvedLanguage, language]);

  const localeFont = getLocaleFontConfig(resolvedLocale);
  const primaryFontFamily = customFontFamily ?? localeFont?.fontFamily;

  return {
    fontFamily: mergeThemeFontFamily(primaryFontFamily, antdTheme.fontFamily),
    // Always load the self-hosted Vazirmatn stylesheet so Persian text renders in
    // Vazirmatn even when the UI locale is en-US or fr-FR (non-fa locales use the
    // unicode-range-scoped `Vazirmatn Persian` alias and download 0 bytes unless
    // Arabic/Persian glyphs appear on screen).
    fontURL: customFontURL ?? localeFont?.fontURL ?? PERSIAN_FONT_URL,
    primaryFontFamily,
  };
};
