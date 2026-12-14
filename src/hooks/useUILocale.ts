import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import persian from '@/../locales/fa-IR/ui.json';
import { getUILocaleAndResources } from '@/libs/getUILocaleAndResources';
import type { UILocaleResources } from '@/libs/getUILocaleAndResources.utils';
import { resolveUILocale } from '@/libs/getUILocaleAndResources.utils';
import { getDocumentDirection } from '@/utils/client/applyDocumentDirection';

// The default locale must be available before the first menu or dialog opens.
const persianResources = { app: persian };

interface UILocale {
  direction: 'ltr' | 'rtl';
  locale: string;
  resources: UILocaleResources | undefined;
}

export const useUILocale = (language?: string): UILocale => {
  const { i18n } = useTranslation();
  const { normalizedLocale, uiLocale } = resolveUILocale(language ?? (i18n.language || 'auto'));
  const [loaded, setLoaded] = useState<{ locale: string; resources: UILocaleResources }>();

  useEffect(() => {
    if (normalizedLocale === 'fa-IR') return;

    let active = true;
    getUILocaleAndResources(normalizedLocale)
      .then((result) => {
        if (active) setLoaded(result);
      })
      .catch((error) => {
        console.error('Failed to load UI locale resources:', error);
      });

    return () => {
      active = false;
    };
  }, [normalizedLocale]);

  return {
    direction: getDocumentDirection(normalizedLocale),
    locale: uiLocale,
    resources:
      normalizedLocale === 'fa-IR'
        ? persianResources
        : loaded?.locale === uiLocale
          ? loaded.resources
          : undefined,
  };
};
