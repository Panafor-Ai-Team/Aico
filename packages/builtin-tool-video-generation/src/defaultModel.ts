import { BRANDING_NAME, DEFAULT_PROVIDER, isManagedProviderId } from '@lobechat/business-const';

export const VIDEO_GENERATION_PROVIDERS = [DEFAULT_PROVIDER] as const;
export const DEFAULT_VIDEO_MODEL_PROVIDER = DEFAULT_PROVIDER;
export const DEFAULT_VIDEO_MODEL_IDS = ['kling-video-v3', 'minimax-video-h3'];

export const videoProviderLabel = (id: string, name?: string) =>
  isManagedProviderId(id.toLowerCase()) || id.toLowerCase() === 'lobehub'
    ? BRANDING_NAME
    : name || id;

export const isVideoGenerationProvider = (providerId: string) =>
  (VIDEO_GENERATION_PROVIDERS as readonly string[]).includes(providerId);

/**
 * True when `id` names the same generator as `target`, including vendor-prefixed
 * OpenRouter forms (`x-ai/grok-imagine-video` ↔ `grok-imagine-video`).
 */
export const matchesVideoModelId = (id: string, target: string): boolean => {
  if (!id || !target) return false;
  if (id === target) return true;
  return id.endsWith(`/${target}`) || target.endsWith(`/${id}`);
};

/** The most preferred default video model present in `candidates`. */
export const pickDefaultVideoModel = <T>(
  candidates: T[],
  getId: (candidate: T) => string,
): T | undefined => {
  for (const defaultId of DEFAULT_VIDEO_MODEL_IDS) {
    const match = candidates.find((candidate) => matchesVideoModelId(getId(candidate), defaultId));
    if (match) return match;
  }
  return undefined;
};

/** Exact id first, then vendor-prefix aliases. */
export const findVideoModelByRequestedId = <T>(
  candidates: T[],
  getId: (candidate: T) => string,
  requestedId: string,
): T | undefined =>
  candidates.find((candidate) => getId(candidate) === requestedId) ??
  candidates.find((candidate) => matchesVideoModelId(getId(candidate), requestedId));
