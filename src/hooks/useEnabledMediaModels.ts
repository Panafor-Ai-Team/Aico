import { BRANDING_NAME, DEFAULT_PROVIDER } from '@lobechat/business-const';
import isEqual from 'fast-deep-equal';
import { useMemo } from 'react';

import {
  formatBrandedProviderId,
  isBrandedOpenRouterProvider,
} from '@/components/Branding/brandedModelId';
import {
  filterAicoManagedProviders,
  isAicoManagedRuntimeProvider,
} from '@/features/AicoBilling/isManagedRuntimeProvider';
import { useAicoBillingSources } from '@/features/AicoBilling/useAicoBillingSources';
import { isAicoManagedProviderMode } from '@/features/Conversation/Error/isAicoManagedProviderMode';
import { filterOrgScopedImageModels } from '@/hooks/orgScopedImageModels';
import { ORG_MODEL_ACCESS_REFRESH_INTERVAL } from '@/hooks/useEnabledChatModels';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { aiModelService } from '@/services/aiModel';
import { aiProviderSelectors, useAiInfraStore } from '@/store/aiInfra';
import { useUserStore } from '@/store/user';
import { authSelectors } from '@/store/user/slices/auth/selectors';
import { type EnabledProviderWithModels } from '@/types/aiProvider';

const withBrandedProviderName = <T extends { id: string; name: string }>(provider: T): T =>
  isBrandedOpenRouterProvider(provider.id)
    ? { ...provider, name: formatBrandedProviderId(provider.id) }
    : provider;

/**
 * Enabled media models for the Create pickers and the chat generation
 * confirmation card.
 *
 * - Personal wallet: the user's enabled managed models. In Aico managed mode only
 *   wallet-backed managed providers are shown (same product rule as chat — never
 *   BYOK Google/OpenAI keys).
 * - Org wallet: the team allow-list only, built from the managed catalog, so the
 *   picker can never offer a model the server will reject with
 *   `MODEL_NOT_ALLOWED`. The product's default image generator is always present,
 *   even without an explicit team grant.
 */
export const useEnabledMediaModels = (
  type: 'image' | 'video',
): {
  isLoading: boolean;
  isManagedStatusLoading: boolean;
  list: EnabledProviderWithModels[];
} => {
  const enabledModelList = useAiInfraStore(
    type === 'image'
      ? aiProviderSelectors.enabledImageModelList
      : aiProviderSelectors.enabledVideoModelList,
    isEqual,
  );
  const signedIn = useUserStore(authSelectors.isLogin);
  const { activeContext: billingContext, loadFailed } = useAicoBillingSources(signedIn);
  const { data: managedStatus, isLoading } = useClientDataSWR('aico-provider-status', () =>
    lambdaClient.aicoBilling.getManagedProviderStatus.query(),
  );

  const waitingForPayer = Boolean(
    signedIn &&
    (loadFailed || !billingContext) &&
    isAicoManagedProviderMode(managedStatus?.managed),
  );
  const orgId =
    billingContext?.source === 'organization' ? billingContext.organizationId : undefined;

  const { data: allowed, error: accessError } = useClientDataSWR(
    orgId ? ['aico-my-allowed-models', orgId] : null,
    () => lambdaClient.organization.getMyAllowedModels.query({ organizationId: orgId! }),
    { refreshInterval: ORG_MODEL_ACCESS_REFRESH_INTERVAL },
  );

  // The catalog is org-independent (it enumerates everything the gateway can
  // offer), so fetch it on mount instead of serializing it behind the billing
  // round-trip that produces orgId. Shared key mirrors the chat model list, so
  // both surfaces reuse one request and poll for removals/disables.
  const { data: catalog, error: catalogError } = useClientDataSWR(
    ['aico-managed-model-catalog'],
    () => aiModelService.getAiProviderModelList(DEFAULT_PROVIDER),
    { refreshInterval: ORG_MODEL_ACCESS_REFRESH_INTERVAL },
  );

  const list = useMemo(() => {
    const raw = (enabledModelList || []).filter(
      (provider) => !isAicoManagedRuntimeProvider(provider.id) || provider.id === DEFAULT_PROVIDER,
    );
    // While status loads, expose an empty list so config init waits (avoids
    // locking onto Google defaults before we know Aico is managed-only).
    if (waitingForPayer || (managedStatus === undefined && isLoading)) return [];
    const scoped = (
      isAicoManagedProviderMode(managedStatus?.managed) ? filterAicoManagedProviders(raw) : raw
    ).map(withBrandedProviderName);

    if (!orgId) {
      if (!Array.isArray(catalog)) return scoped;

      const liveMediaIds = new Set(
        catalog
          .filter((model) => model.type === type && model.enabled !== false)
          .map((model) => model.id),
      );

      return scoped
        .map((provider) =>
          isAicoManagedRuntimeProvider(provider.id)
            ? {
                ...provider,
                children: provider.children.filter((child) => liveMediaIds.has(child.id)),
              }
            : provider,
        )
        .filter((provider) => provider.children.length > 0);
    }

    // Fail closed while allow-list or catalog loads: hide managed models until known.
    if (!allowed || !catalog) {
      return scoped.filter((provider) => !isAicoManagedRuntimeProvider(provider.id));
    }

    const children = filterOrgScopedImageModels(catalog, allowed.modelIds, type);
    const byok = scoped.filter((provider) => !isAicoManagedRuntimeProvider(provider.id));

    if (children.length === 0) return byok;

    const managedFromPersonal = scoped.find((provider) =>
      isAicoManagedRuntimeProvider(provider.id),
    );

    const orgProvider: EnabledProviderWithModels = {
      children,
      id: managedFromPersonal?.id ?? DEFAULT_PROVIDER,
      name: managedFromPersonal?.name ?? BRANDING_NAME,
      source: managedFromPersonal?.source ?? 'builtin',
    };

    return [orgProvider, ...byok];
  }, [allowed, catalog, enabledModelList, isLoading, managedStatus, orgId, type, waitingForPayer]);

  const isOrgScopeLoading = Boolean(
    orgId && ((!allowed && !accessError) || (!catalog && !catalogError)),
  );
  const isManagedStatusLoading = managedStatus === undefined && Boolean(isLoading);

  return {
    /** True while any dependency of the picker list is still hydrating. */
    isLoading: !loadFailed && (waitingForPayer || isManagedStatusLoading || isOrgScopeLoading),
    isManagedStatusLoading,
    list,
  };
};
