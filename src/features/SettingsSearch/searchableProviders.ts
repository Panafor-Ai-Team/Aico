import { BRANDING_PROVIDER, DEFAULT_PROVIDER, isManagedProviderId } from '@lobechat/business-const';

/** Legacy gateway IDs redirect to the same managed settings screen. */
export const searchableProviders = <T extends { id: string }>(
  providers: readonly T[],
  managed: boolean,
) =>
  providers.filter(
    ({ id }) =>
      id === DEFAULT_PROVIDER || (!managed && !isManagedProviderId(id) && id !== BRANDING_PROVIDER),
  );
