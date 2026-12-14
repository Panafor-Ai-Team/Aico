import {
  BRANDING_PROVIDER,
  DEFAULT_MANAGED_PROVIDER_ID,
  isManagedProviderId,
} from '@lobechat/business-const';

import { isCustomBranding } from '@/const/version';

import { getBrandingModelSlug, isBrandedOpenRouterProvider } from './brandedModelId';

// Keep old provider URLs working while editing the current generation provider.
export const toProviderRouteSegment = (providerId: string | null | undefined): string => {
  const id = providerId ?? '';
  return isCustomBranding && (id === BRANDING_PROVIDER || isBrandedOpenRouterProvider(id))
    ? getBrandingModelSlug()
    : id;
};

/**
 * Inverse of {@link toProviderRouteSegment}: a URL segment back to the stored id.
 *
 * Deliberately permissive. `BRANDING_PROVIDER` itself still resolves, so links
 * and bookmarks minted before the pretty URL existed keep working.
 */
export const fromProviderRouteSegment = (segment: string | null | undefined): string => {
  const raw = segment ?? '';
  if (!isCustomBranding) return raw;
  const normalized = raw.trim().toLowerCase();
  return normalized === getBrandingModelSlug() || isManagedProviderId(normalized)
    ? DEFAULT_MANAGED_PROVIDER_ID
    : raw;
};

/** True when this URL segment addresses the branded managed provider. */
export const isBrandedProviderRouteSegment = (segment: string | null | undefined): boolean =>
  Boolean(
    isCustomBranding &&
    segment &&
    fromProviderRouteSegment(segment) === DEFAULT_MANAGED_PROVIDER_ID,
  );
