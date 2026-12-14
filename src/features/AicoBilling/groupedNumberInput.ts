/**
 * Thousand-grouped display helpers for `InputNumber`.
 * Keeps Latin digits + comma grouping so paste/parse stays predictable across locales.
 */

const GROUP_SEP = /[,\u066C\s]/g;
const ARABIC_DECIMAL = /\u066B/g;

/** Format a numeric InputNumber value as `1,234,567.89`. */
export const formatGroupedNumberInput = (value: string | number | undefined): string => {
  if (value === undefined || value === null || value === '') return '';

  const raw = String(value);
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [intPart, ...fracParts] = unsigned.split('.');
  const grouped = intPart.replaceAll(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = fracParts.length > 0 ? `${grouped}.${fracParts.join('.')}` : grouped;

  return negative ? `-${body}` : body;
};

/** Strip grouping separators (and normalize Persian decimal) for InputNumber parsing. */
export const parseGroupedNumberInput = (value: string | undefined): string => {
  if (!value) return '';
  return value
    .replaceAll(/[۰-۹٠-٩]/g, (digit) => String(digit.charCodeAt(0) & 15))
    .replaceAll(ARABIC_DECIMAL, '.')
    .replaceAll(GROUP_SEP, '');
};

/** Spread onto `@lobehub/ui` `InputNumber` for Latin-digit thousand-separated display. */
export const groupedNumberInputProps = {
  format: { useGrouping: true },
  locale: 'en-US',
  onPasteCapture: (event: React.ClipboardEvent) => {
    const input = event.target;
    if (
      !(input instanceof HTMLInputElement) ||
      input.disabled ||
      input.readOnly ||
      event.defaultPrevented
    )
      return;
    const text = event.clipboardData.getData('text/plain');
    if (!/[۰-۹٠-٩٫٬\s]/.test(text)) return;
    event.preventDefault();
    const start = input.selectionStart ?? 0;
    const end = input.selectionEnd ?? start;
    const amount = parseGroupedNumberInput(text);
    const value = input.value.slice(0, start) + amount + input.value.slice(end);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.setSelectionRange(start + amount.length, start + amount.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  },
  onInputCapture: ({ target }: { target: EventTarget }) => {
    if (!(target instanceof HTMLInputElement) || !/[۰-۹٠-٩٫٬\s]/.test(target.value)) return;
    const cursor = target.selectionStart;
    const prefix = target.value.slice(0, cursor ?? undefined);
    // Keep React's tracked value unchanged until its change handler reads the input.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(target, parseGroupedNumberInput(target.value));
    if (cursor !== null) {
      const next = parseGroupedNumberInput(prefix).length;
      target.setSelectionRange(next, next);
    }
  },
} as const;
