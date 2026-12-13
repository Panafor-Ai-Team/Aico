import { BRANDING_NAME } from './branding';
import {
  DEFAULT_MINI_MODEL,
  DEFAULT_PROVIDER,
  MANAGED_EMBEDDING_MODEL,
  MANAGED_IMAGE_MODEL,
} from './llm';
import { isCvcModelId } from './managedProvider';

export { isManagedAutoModelId } from './managedProvider';

// Historical values for reading older settings and usage records only.
export const OPENROUTER_AUTO_MODEL_ID = 'openrouter/auto';
export const MANAGED_AUTO_MODEL_ID = OPENROUTER_AUTO_MODEL_ID;
export const OPENROUTER_AUTO_DISPLAY_NAME = `${BRANDING_NAME} Auto`;

const IMAGE_MODEL_SUFFIX = ':image';

// Shared image generation default, independent of the chat model.
export const DEFAULT_AUTO_IMAGE_MODEL_PROVIDER = DEFAULT_PROVIDER;

export const DEFAULT_AUTO_IMAGE_MODEL_IDS = [MANAGED_IMAGE_MODEL] as const;

export const DEFAULT_AUTO_IMAGE_MODEL_ID = DEFAULT_AUTO_IMAGE_MODEL_IDS[0];

/**
 * True when `id` is the same generator as `target`, including:
 * - exact id / `:image` sibling (catalog clones)
 * - vendor-prefixed OpenRouter forms (`openai/gpt-image-2` ↔ `gpt-image-2`)
 */
export const matchesImageModelId = (id: string, target: string): boolean => {
  if (!id || !target) return false;
  if (id === target) return true;
  if (id === `${target}${IMAGE_MODEL_SUFFIX}` || target === `${id}${IMAGE_MODEL_SUFFIX}`) {
    return true;
  }

  const stripImage = (value: string) =>
    value.endsWith(IMAGE_MODEL_SUFFIX) ? value.slice(0, -IMAGE_MODEL_SUFFIX.length) : value;
  const baseId = stripImage(id);
  const baseTarget = stripImage(target);
  if (baseId === baseTarget) return true;

  // `openai/gpt-image-2` matches target `gpt-image-2`, and the reverse.
  if (baseId.endsWith(`/${baseTarget}`) || baseTarget.endsWith(`/${baseId}`)) return true;

  return false;
};

/**
 * Catalog sync stores chat models with image output under an `:image` suffix, so
 * a pinned default can legitimately show up under either id. OpenRouter also
 * vendor-prefixes the same generator (`openai/gpt-image-2`).
 */
export const isDefaultAutoImageModelId = (id: string): boolean =>
  DEFAULT_AUTO_IMAGE_MODEL_IDS.some((defaultId) => matchesImageModelId(id, defaultId));

/** The most preferred default image model present in `candidates`. */
export const pickDefaultAutoImageModel = <T>(
  candidates: T[],
  getId: (candidate: T) => string,
): T | undefined => {
  for (const defaultId of DEFAULT_AUTO_IMAGE_MODEL_IDS) {
    const match = candidates.find((candidate) => matchesImageModelId(getId(candidate), defaultId));
    if (match) return match;
  }
  return undefined;
};

/**
 * Resolve a requested image model id against a catalog list. Prefers an exact
 * id hit, then vendor-prefix / `:image` aliases (e.g. `gpt-image-2` →
 * `openai/gpt-image-2` on OpenRouter).
 */
export const findImageModelByRequestedId = <T>(
  candidates: T[],
  getId: (candidate: T) => string,
  requestedId: string,
): T | undefined => {
  const exact = candidates.find((candidate) => getId(candidate) === requestedId);
  if (exact) return exact;
  return candidates.find((candidate) => matchesImageModelId(getId(candidate), requestedId));
};

export type OpenRouterDefaultModelCandidate = {
  id: string;
  releasedAt?: string | null;
  type?: string | null;
};

// The provider curates its own chat list. A reset must not re-enable
// namespaced models left behind by an old OpenRouter sync.
export const computeDefaultEnabledOpenRouterModelIds = (
  models: OpenRouterDefaultModelCandidate[],
): Set<string> =>
  new Set(
    models
      .filter(({ id, type }) =>
        type === 'embedding' ? id === MANAGED_EMBEDDING_MODEL : isCvcModelId(id),
      )
      .map(({ id }) => id),
  );

export const pickPreferredDefaultOpenRouterModelId = (
  enabledIds: Iterable<string>,
): string | null => {
  const ids = [...enabledIds].filter(isCvcModelId);
  return ids.includes(DEFAULT_MINI_MODEL) ? DEFAULT_MINI_MODEL : (ids[0] ?? null);
};

/**
 * Ensure specific catalog cards exist by id (inject any card whose id is missing
 * from the snapshot, preserving the rest). Used for cards the live OpenRouter
 * `/models` listing omits, such as embedding models (the
 * OpenRouter embeddings API isn't covered by that listing endpoint).
 */
export const ensureOpenRouterModels = <T extends { id: string }>(
  models: T[],
  extraCards: T[],
): T[] => {
  const existingIds = new Set(models.map((m) => m.id));
  const missing = extraCards.filter((card) => !existingIds.has(card.id));
  return missing.length > 0 ? [...missing, ...models] : models;
};
