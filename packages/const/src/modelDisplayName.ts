/**
 * Matches a space-separated `<major> <minor>` model version pair whose decimal
 * dot was turned into a space when an upstream gateway humanized a hyphenated
 * model ID (for example `claude-opus-5-5` → `Anthropic · Claude Opus 5 5` →
 * `Anthropic · Claude Opus 5.5`).
 *
 * Guarded against:
 * - already-dotted versions (`3.1 8B`, `4.5 21B`) via negative lookbehind `(?<![.\d])`
 * - parameter/context sizes (`Llama 3 8B`, `Qwen3 4B`, `MiniMax M1 80K`, `WizardLM-2 8x22B`)
 * - 4-digit release dates (`Kimi K2 0905`, `DeepSeek R1 0528`, `GPT-4 0613`)
 */
const SPACE_SEPARATED_VERSION_PATTERN = /(?<![.\d])(\d{1,2}) (\d)(?=$|[\s\-·,/):\]])/g;

/**
 * Restores missing decimal dots between space-separated version digits in model
 * display names while leaving parameter counts, dates, and already-dotted names
 * intact.
 */
export const normalizeModelDisplayName = (displayName: string): string =>
  displayName.replaceAll(SPACE_SEPARATED_VERSION_PATTERN, '$1.$2');
