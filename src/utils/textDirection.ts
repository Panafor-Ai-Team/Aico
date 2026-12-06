import type { ReactNode } from 'react';
import { isRtlLang } from 'rtl-detect';

export type TextDirection = 'ltr' | 'rtl' | null;

/**
 * First-strong character direction (Unicode bidi base direction).
 * Skips neutrals; returns rtl for Arabic/Persian/Hebrew strong chars,
 * ltr for Latin (and other LTR) letters. Digits alone do not set direction.
 */
const RTL_STRONG =
  /[\u0590-\u05FF\u0600-\u06FF\u0700-\u074F\u0750-\u077F\u0780-\u07BF\u08A0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u;
const LTR_STRONG = /[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02B8\u0400-\u04FF]/u;
const FENCED_CODE_BLOCK = /```[\s\S]*?```/g;
const INLINE_CODE = /`[^`]*`/g;
const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+/gi;
const SMART_RTL_THRESHOLD = 0.3;

export const getTextDirectionFromFirstStrong = (text: string): TextDirection => {
  for (const char of text) {
    if (RTL_STRONG.test(char)) return 'rtl';
    if (LTR_STRONG.test(char)) return 'ltr';
  }
  return null;
};

/**
 * Strip fenced code blocks, inline code spans, and URLs before measuring
 * directional letter balance so technical tokens do not force Persian prose LTR.
 */
const stripDirectionalNoise = (text: string): string =>
  text.replaceAll(FENCED_CODE_BLOCK, ' ').replaceAll(INLINE_CODE, ' ').replaceAll(URL_PATTERN, ' ');

/**
 * Smart base text direction for rendered messages and paragraphs.
 *
 * - Strips fenced/inline code and URLs before counting directional letters.
 * - Returns `null` when no strong letters remain (digits, emoji, punctuation,
 *   or code/URL-only text) so callers fall back to the active app UI direction.
 * - Returns `'rtl'` when the first strong character is RTL (e.g. Persian
 *   sentence containing long English terms) OR when RTL letters reach at least
 *   30% of strong letters (e.g. "Docker بالا نمیاد", "React چیه؟").
 * - Otherwise returns `'ltr'`.
 */
export const getSmartTextDirection = (text: string): TextDirection => {
  const cleaned = stripDirectionalNoise(text);
  let firstStrong: TextDirection = null;
  let rtlCount = 0;
  let ltrCount = 0;

  for (const char of cleaned) {
    if (RTL_STRONG.test(char)) {
      if (!firstStrong) firstStrong = 'rtl';
      rtlCount++;
    } else if (LTR_STRONG.test(char)) {
      if (!firstStrong) firstStrong = 'ltr';
      ltrCount++;
    }
  }

  const total = rtlCount + ltrCount;
  if (total === 0) return null;
  if (firstStrong === 'rtl') return 'rtl';
  return rtlCount / total >= SMART_RTL_THRESHOLD ? 'rtl' : 'ltr';
};

/**
 * Resolve fallback UI direction from the active i18n language or document dir.
 */
export const resolveAppDirection = (language?: string): 'ltr' | 'rtl' => {
  if (language) return isRtlLang(language) ? 'rtl' : 'ltr';
  if (typeof document !== 'undefined') {
    const docDir = document.dir || document.documentElement?.dir;
    if (docDir === 'rtl' || docDir === 'ltr') return docDir;
  }
  return 'ltr';
};

/**
 * Concatenate the text of a ReactNode tree (plain strings, arrays, fragments,
 * elements such as stream-animation spans). Lets message-level `dir` resolve
 * from the actual words even when children are not a single string — otherwise
 * the direction silently falls back to the page direction mid-stream.
 */
export const extractTextFromReactNode = (node: ReactNode): string => {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractTextFromReactNode).join('');
  if (typeof node === 'object' && 'props' in node) {
    return extractTextFromReactNode((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return '';
};
