const PERSIAN_LOCALE_RE = /^fa(?:[-_]|$)/i;

export const isPersianLocale = (locale: string): boolean => PERSIAN_LOCALE_RE.test(locale.trim());

export const PERSIAN_NATURAL_TONE_INSTRUCTION =
  'When replying in Persian (Farsi), use natural, everyday conversational Persian (فارسی محاوره‌ایِ روان، طبیعی و محترمانه) — avoid overly formal, stiff, or bookish phrasing unless the user explicitly asks for formal, academic, or official writing.';

export const getBaseReplyLanguageInstruction = (locale: string): string =>
  `Preferred reply language: ${locale}. Use this language unless the user explicitly asks to switch.`;

/** A reply-language preference is injected only when the user chose a locale. */
export const getReplyLanguageInstruction = (locale: string): string => {
  const base = getBaseReplyLanguageInstruction(locale);

  return isPersianLocale(locale) ? `${base} ${PERSIAN_NATURAL_TONE_INSTRUCTION}` : base;
};
