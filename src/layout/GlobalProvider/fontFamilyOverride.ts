import { genFontFamily, genFontFamilyCode } from '@lobehub/ui';

import { PERSIAN_FALLBACK_FONT_FAMILY } from '@/utils/client/localeFont';

interface FontFamilyOverrideParams {
  customFontFamily?: string;
  locale?: string;
  userFontFamily?: string;
  userFontFamilyCode?: string;
}

const hasFont = (font?: string) => !!font?.trim();

const withPersianFallback = (stack: string): string => {
  if (stack.includes('Vazirmatn')) return stack;
  const quoted = `"${PERSIAN_FALLBACK_FONT_FAMILY}"`;
  if (stack.includes('"SF Arabic"')) {
    return stack.replace('"SF Arabic"', `${quoted},"SF Arabic"`);
  }
  if (stack.includes('Arial,')) {
    return stack.replace('Arial,', `Arial,${quoted},`);
  }
  return `${stack},${quoted}`;
};

export const resolveFontFamilyOverride = ({
  customFontFamily,
  locale,
  userFontFamily,
  userFontFamilyCode,
}: FontFamilyOverrideParams) => ({
  fontFamily:
    hasFont(userFontFamily) || hasFont(customFontFamily)
      ? withPersianFallback(genFontFamily({ locale, prepend: [userFontFamily, customFontFamily] }))
      : undefined,
  fontFamilyCode: hasFont(userFontFamilyCode)
    ? withPersianFallback(genFontFamilyCode({ locale, prepend: [userFontFamilyCode] }))
    : undefined,
});
