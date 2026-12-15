import { getLocalizedBrandingName } from '@lobechat/business-const';
import { useTranslation } from 'react-i18next';

import {
  fromProviderRouteSegment,
  isBrandedProviderRouteSegment,
} from '@/components/Branding/brandedProviderRoute';
import { usePublishDynamicRouteMeta } from '@/features/RouteMeta/usePublishDynamicRouteMeta';
import type { DynamicRouteMetaProps } from '@/spa/router/routeMeta';
import { aiProviderSelectors, useAiInfraStore } from '@/store/aiInfra';

/** Names the tab after the open provider, from the list and detail the provider page loads. */
const ProviderDynamicMeta = ({ onResolve, params }: DynamicRouteMetaProps) => {
  const { i18n } = useTranslation();
  const routeSegment = params.providerId ?? '';
  const isBranded = isBrandedProviderRouteSegment(routeSegment);
  const providerId = fromProviderRouteSegment(routeSegment);
  const storeName = useAiInfraStore(
    (s) =>
      aiProviderSelectors.providerDetailById(providerId)(s)?.name ||
      s.aiProviderList.find((item) => item.id === providerId)?.name,
  );
  const name = isBranded ? getLocalizedBrandingName(i18n.language) : storeName;

  usePublishDynamicRouteMeta({ title: name || undefined }, onResolve);

  return null;
};

export default ProviderDynamicMeta;
