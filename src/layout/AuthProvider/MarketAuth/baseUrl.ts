import { productLink } from '@lobechat/const/url';

/** Only a configured, independent Market can open a browser authorization flow. */
export const getMarketBaseUrl = (): string | undefined => {
  const injected =
    typeof window === 'undefined' ? undefined : window.__SERVER_CONFIG__?.clientEnv?.marketBaseUrl;

  return productLink(injected?.trim() || process.env.NEXT_PUBLIC_MARKET_BASE_URL?.trim());
};
