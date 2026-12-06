import { getTextDirectionFromFirstStrong } from '@/utils/textDirection';

/**
 * Computes direction attributes for the progressive-load fallback `<textarea>`.
 *
 * Empty and neutral-only values leave `dir` undefined so the textarea inherits
 * the document direction (`rtl` in `fa-IR`, `ltr` in `en-US`) instead of
 * letting Chromium resolve `dir="auto"` / `unicode-bidi: plaintext` to LTR via
 * UAX #9 P3. `unicode-bidi: plaintext` is enabled only once non-whitespace text
 * exists after a newline so multi-line mixed-language input stays per-line.
 */
export const resolveInputFallbackBidi = (
  value: string,
): { dir: 'ltr' | 'rtl' | undefined; multilinePlaintext: boolean } => ({
  dir: getTextDirectionFromFirstStrong(value) ?? undefined,
  multilinePlaintext: /\n[^\n]*\S/.test(value),
});
