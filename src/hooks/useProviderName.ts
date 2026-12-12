import { getProviderDisplayName } from 'model-bank/modelProviders';

import {
  formatBrandedProviderId,
  isBrandedOpenRouterProvider,
} from '@/components/Branding/brandedModelId';

export const useProviderName = (provider: string) => {
  if (isBrandedOpenRouterProvider(provider)) return formatBrandedProviderId(provider);

  return getProviderDisplayName(provider);
};
