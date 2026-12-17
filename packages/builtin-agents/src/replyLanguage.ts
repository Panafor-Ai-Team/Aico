const PERSIAN_LOCALE_RE = /^fa(?:[-_]|$)/i;

export const isPersianLocale = (locale: string): boolean => PERSIAN_LOCALE_RE.test(locale.trim());

export const PERSIAN_NATURAL_TONE_INSTRUCTION =
  'When replying in Persian (Farsi), use natural, everyday conversational Persian (فارسی محاوره‌ایِ روان، طبیعی و محترمانه) — avoid overly formal, stiff, or bookish phrasing unless the user explicitly asks for formal, academic, or official writing.';

const matchPrompt =
  "For each reply, follow any explicitly requested output language, including translation requests. Otherwise use the language of the user's latest message. In mixed messages, follow the user's own request, ignoring quoted text, code and tool output. Do not infer the reply language from the persona, interface, or previous replies. If the language is unclear, use Persian (fa-IR).";

const isAutomatic = (locale: string) => !locale || locale === 'auto';

export const getBaseReplyLanguageInstruction = (locale = ''): string =>
  isAutomatic(locale)
    ? matchPrompt
    : `Preferred reply language: ${locale}. Use this language unless the user explicitly asks to switch.`;

/** Missing and explicitly automatic settings both follow the current prompt. */
export const getReplyLanguageInstruction = (locale = ''): string => {
  const base = getBaseReplyLanguageInstruction(locale);

  return isAutomatic(locale) || isPersianLocale(locale)
    ? `${base} ${PERSIAN_NATURAL_TONE_INSTRUCTION}`
    : base;
};
