import type {
  LoadI18nNamespaceModuleParams,
  LoadI18nNamespaceModuleWithFallbackParams,
} from './loadI18nNamespaceModule';

type NamespaceModule = { default: Record<string, unknown> };
type NamespaceLoaderMap = Record<string, () => Promise<NamespaceModule>>;

const defaultLoaders = import.meta.glob([
  '/packages/locales/src/default/*.ts',
  '!/packages/locales/src/default/*.test.ts',
  '!/packages/locales/src/default/*.vite.ts',
  '!/packages/locales/src/default/index.ts',
]) as NamespaceLoaderMap;
const localeLoaders = import.meta.glob('/locales/*/*.json') as NamespaceLoaderMap;
const desktopLocales = import.meta.glob('/locales/*/desktop/panabot*.json') as NamespaceLoaderMap;

const getDefaultKey = (ns: string) => `/packages/locales/src/default/${ns}.ts`;
const getLocaleKey = (lng: string, ns: string) => `/locales/${lng}/${ns}.json`;

export const loadI18nNamespaceModule = async (
  params: LoadI18nNamespaceModuleParams,
): Promise<NamespaceModule> => {
  const { defaultLang, normalizeLocale, lng, ns } = params;

  if (ns === 'panabot') {
    const locale = normalizeLocale(lng);
    const fragments = await Promise.all(
      ['panabot', 'panabot-integrations', 'panabot-tools'].map((name) => {
        const localized = desktopLocales[`/locales/${locale}/desktop/${name}.json`];
        return (localized ?? desktopLocales[`/locales/en-US/desktop/${name}.json`])();
      }),
    );
    return { default: Object.assign({}, ...fragments.map((fragment) => fragment.default)) };
  }

  if (lng === defaultLang) {
    // Aico's default language (fa-IR) ships as locale JSON; the TS sources are English.
    const loadDefaultLocale = localeLoaders[getLocaleKey(defaultLang, ns)];
    if (loadDefaultLocale) return loadDefaultLocale();

    const load = defaultLoaders[getDefaultKey(ns)];
    if (!load) throw new Error(`Missing default namespace: ${ns}`);
    return load();
  }

  const normalizedLng = normalizeLocale(lng);
  const loadLocale = localeLoaders[getLocaleKey(normalizedLng, ns)];
  if (loadLocale) return loadLocale();

  const loadDefault = defaultLoaders[getDefaultKey(ns)];
  if (!loadDefault) throw new Error(`Missing default namespace: ${ns}`);
  return loadDefault();
};

export type {
  LoadI18nNamespaceModuleParams,
  LoadI18nNamespaceModuleWithFallbackParams,
} from './loadI18nNamespaceModule';

export const loadI18nNamespaceModuleWithFallback = async (
  params: LoadI18nNamespaceModuleWithFallbackParams,
): Promise<NamespaceModule> => {
  const { onFallback, ...rest } = params;
  try {
    return await loadI18nNamespaceModule(rest);
  } catch (error) {
    onFallback?.({ error, lng: rest.lng, ns: rest.ns });
    if (rest.ns === 'panabot') return import('@/locales/default/desktop/panabot');
    const loadDefault = defaultLoaders[getDefaultKey(rest.ns)];
    if (!loadDefault) throw error;
    return loadDefault();
  }
};
