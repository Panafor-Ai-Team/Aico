import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

export const useEditorLocalization = () => {
  const {
    i18n: { getResourceBundle, language, resolvedLanguage },
    ready,
  } = useTranslation('editor');

  const activeLanguage = resolvedLanguage || language;

  return useMemo(
    () =>
      ready
        ? (getResourceBundle(activeLanguage, 'editor') ?? getResourceBundle(language, 'editor'))
        : undefined,
    [activeLanguage, getResourceBundle, language, ready],
  );
};
