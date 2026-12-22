// Count UTF-16 units, the same limit enforced by the editor and API.
export const MAX_ASSISTANT_SOURCE_LENGTH = 8000;

// Require printable Unicode. Preserve tab, CR/LF and Persian joiners, but
// reject binary control bytes and unpaired surrogates before persistence.
export function validAssistantSource(text: string) {
  return (
    text.length <= MAX_ASSISTANT_SOURCE_LENGTH &&
    !/[\p{Cc}\p{Cs}]/u.test(text.replaceAll(/[\t\r\n]/g, ''))
  );
}
