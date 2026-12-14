import { ACCEPTANCE_REVIEW_ACTIVATION_PARAM } from '@lobechat/const';
import { productLink } from '@lobechat/const/url';
import { normalizeSiteOrigin, type SiteOriginError } from '@lobechat/utils/siteOrigin';

const HTML_ATTRIBUTE_ESCAPES: Record<string, string> = {
  '"': '&quot;',
  '&': '&amp;',
  "'": '&#39;',
  '<': '&lt;',
  '>': '&gt;',
};

const escapeAttribute = (value: string) =>
  value.replaceAll(/["&'<>]/g, (char) => HTML_ATTRIBUTE_ESCAPES[char]);

export const siteSnippet = (
  siteId: string,
  server: string,
  sdkUrl = process.env.NEXT_PUBLIC_ACCEPTANCE_SDK_URL,
) => {
  if (!sdkUrl || !/^https?:\/\//i.test(sdkUrl) || !productLink(sdkUrl) || !productLink(server))
    return;

  return `<script src="${escapeAttribute(sdkUrl)}" data-site="${escapeAttribute(siteId)}" data-server="${escapeAttribute(server)}"></script>`;
};

/**
 * Opens a site with the toolbar activated. A site only stores origins (paths,
 * queries and hashes are rejected), so this always targets the origin root;
 * the parameter is what tells the SDK which acceptance to review.
 */
export const reviewLink = (origins: string[], acceptanceId?: null | string) => {
  const origin = origins.find((item) => productLink(item) && !item.includes('://*.'));
  if (!origin || !acceptanceId) return null;

  // Origins are normalized on write, so this only keeps a drifted row out of a
  // rendered href instead of crashing the card.
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.searchParams.set(ACCEPTANCE_REVIEW_ACTIVATION_PARAM, acceptanceId);
    return url.toString();
  } catch {
    return null;
  }
};

export const checkOrigins = (origins: string[]): (SiteOriginError | undefined)[] =>
  origins.map((origin) => {
    if (!origin.trim()) return undefined;
    const result = normalizeSiteOrigin(origin);
    return result.ok ? undefined : result.reason;
  });

const SERVER_ORIGIN_ERROR = /^invalidOrigin:(\d+):(\w+)$/;

export const originErrorFromServer = (error: unknown) => {
  const match = error instanceof Error ? SERVER_ORIGIN_ERROR.exec(error.message) : null;
  return match ? { index: Number(match[1]), reason: match[2] as SiteOriginError } : undefined;
};
