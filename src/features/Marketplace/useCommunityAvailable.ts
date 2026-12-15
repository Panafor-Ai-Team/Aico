import { getMarketBaseUrl } from '@/layout/AuthProvider/MarketAuth/baseUrl';
import { useServerConfigStore } from '@/store/serverConfig';
import { serverConfigSelectors } from '@/store/serverConfig/selectors';

/** Community lists, sign-in and publishing require a configured Market. */
export const useCommunityAvailable = () => {
  const trusted = useServerConfigStore(serverConfigSelectors.enableMarketTrustedClient);
  return trusted || !!getMarketBaseUrl();
};
