import urlJoin from 'url-join';

const upstreamHost =
  /(?:^|\.)(?:lobehub\.(?:com|cn|dev|ai|net)|lobechat\.(?:com|cn)|lobe\.chat|lobeobjects\.space)$/i;

/** Catalogs may contain upstream links even when all local URLs are branded. */
export const isUpstreamLink = (href?: string | null): boolean => {
  if (!href) return false;
  try {
    const value = href.trim();
    const url = new URL(
      /^[\w.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(value) ? `https://${value}` : value,
      'https://local.invalid',
    );
    const host = url.hostname.replace(/\.$/, '').replace(/^www\./, '');
    if (upstreamHost.test(host)) return true;
    const path = decodeURIComponent(url.pathname).replace(/^\/+/, '/');
    if (url.protocol === 'mailto:') return upstreamHost.test(path.split('@').pop() ?? '');
    if (host === 'play.google.com') return url.searchParams.get('id') === 'com.lobehub.app';
    if (host === 'testflight.apple.com') return path === '/join/2ZbjX4Qp';
    if (
      [
        'github.com',
        'raw.githubusercontent.com',
        'codeload.github.com',
        'linear.app',
        'x.com',
        'twitter.com',
        'youtube.com',
        'medium.com',
        'npmjs.com',
        'huggingface.co',
      ].includes(host)
    )
      return /^\/(?:orgs\/|package\/)?@?(?:lobehub|lobechat)(?:\/|$)/i.test(path);
    return false;
  } catch {
    return false;
  }
};

export const productLink = (href?: string | null): string | undefined =>
  href && !isUpstreamLink(href) ? href : undefined;

/**
 * Keys must be written out literally — a `process.env[name]` lookup with a
 * variable key is not statically analysable, so esbuild leaves it as
 * `({})[name]` in the SPA bundle and it always reads `undefined`. See the note
 * in `@lobechat/business-const`'s `branding.ts` for the full explanation.
 */
const envUrl = (value: string | undefined, fallback: string) =>
  productLink(value?.trim()) || fallback;

const defaultAppUrl =
  process.env.NODE_ENV === 'development' ? 'http://localhost:3010' : 'http://localhost:3210';

export const OFFICIAL_URL = envUrl(
  process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL,
  defaultAppUrl,
);
// SPA bundles are built before Preview has a hostname. Share from the live app.
export const APP_ORIGIN =
  typeof window !== 'undefined' &&
  /^https?:$/.test(window.location?.protocol) &&
  !isUpstreamLink(window.location.origin)
    ? window.location.origin
    : OFFICIAL_URL;
export const OFFICIAL_SITE = envUrl(
  process.env.BRANDING_SITE_URL ?? process.env.NEXT_PUBLIC_BRANDING_SITE_URL,
  APP_ORIGIN,
);
export const OFFICIAL_DOMAIN = (() => {
  try {
    return new URL(OFFICIAL_SITE).hostname;
  } catch {
    return 'localhost';
  }
})();

// Trust is based on configuration, independent of the current browser tab.
export const OFFICIAL_CLOUD_URL = envUrl(
  process.env.BRANDING_SITE_URL ?? process.env.NEXT_PUBLIC_BRANDING_SITE_URL,
  OFFICIAL_URL,
);

export const isOfficialCloudServer = (url?: string): boolean => {
  if (!url) return false;
  try {
    const { hostname } = new URL(url);
    const domain = new URL(OFFICIAL_CLOUD_URL).hostname;
    return hostname === domain || hostname.endsWith(`.${domain}`);
  } catch {
    return false;
  }
};

export const OFFICIAL_DEVICE_GATEWAY_URL = 'https://device-gateway.lobehub.com';
export const OFFICIAL_AGENT_GATEWAY_URL = 'https://agent-gateway.lobehub.com';

export const OG_URL = '/og/og.webp?v=2';

export const LobeHubPath = {
  webapi: {
    modelConfig: '/webapi/lobehub-model-config',
  },
} as const;

export const GITHUB_REPOSITORY = 'Panafor-Ai-Team/Aico';
export const GITHUB = `https://github.com/${GITHUB_REPOSITORY}`;
export const PROJECT_DOCS = urlJoin(GITHUB, 'tree/canary/docs');
export const GITHUB_ISSUES = urlJoin(GITHUB, 'issues/new');
export const CHANGELOG_PATH = '/changelog';
export const CHANGELOG = CHANGELOG_PATH;

export const DOCUMENTS = urlJoin(OFFICIAL_SITE, '/docs');
export const USAGE_DOCUMENTS = urlJoin(DOCUMENTS, '/usage');
export const SELF_HOSTING_DOCUMENTS = urlJoin(DOCUMENTS, '/self-hosting');
export const DATABASE_SELF_HOSTING_URL = urlJoin(SELF_HOSTING_DOCUMENTS, '/server-database');

// use this for the link
export const DOCUMENTS_REFER_URL = `${DOCUMENTS}?utm_source=chat_preview`;

export const WIKI_PLUGIN_GUIDE = urlJoin(USAGE_DOCUMENTS, '/plugins/development');
export const MANUAL_UPGRADE_URL = urlJoin(SELF_HOSTING_DOCUMENTS, '/advanced/upstream-sync');

export const BLOG = urlJoin(OFFICIAL_SITE, 'blog');

export const ABOUT = OFFICIAL_SITE;
export const FEEDBACK = GITHUB_ISSUES;
/** Same-origin auth SPA routes — prefer these for in-app links. */
export const PRIVACY_PATH = '/privacy';
export const TERMS_PATH = '/terms';

export const PRIVACY_URL = urlJoin(OFFICIAL_SITE, PRIVACY_PATH);
export const TERMS_URL = urlJoin(OFFICIAL_SITE, TERMS_PATH);

export const PLUGINS_INDEX_URL = urlJoin(APP_ORIGIN, 'marketplace/mcp');

export const OPS_ASSETS_BASE_URL = 'https://chat-cloud.lobeobjects.space/dc/ops-assets';

export const MORE_MODEL_PROVIDER_REQUEST_URL = GITHUB_ISSUES;
export const MORE_FILE_PREVIEW_REQUEST_URL = GITHUB_ISSUES;

export const AGENTS_INDEX_GITHUB = GITHUB;
export const AGENTS_INDEX_GITHUB_ISSUE = GITHUB_ISSUES;
export const AGENTS_OFFICIAL_URL = urlJoin(APP_ORIGIN, 'marketplace/agent');
export const WORKSPACE_OFFICIAL_URL = urlJoin(APP_ORIGIN, 'marketplace/workspace');

export const AGENT_CHAT_URL = (agentId: string, mobile?: boolean) => {
  if (mobile) return `/agent/${agentId}`;
  return `/agent/${agentId}`;
};

export const AGENT_CHAT_TOPIC_URL = (agentId: string, topicId: string, mobile?: boolean) => {
  if (mobile) return urlJoin('/agent', agentId, topicId);
  return urlJoin('/agent', agentId, topicId);
};

export const AGENT_CHAT_TOPIC_PAGE_URL = (agentId: string, topicId: string, mobile?: boolean) => {
  if (mobile) return urlJoin('/agent', agentId, topicId, 'page');
  return urlJoin('/agent', agentId, topicId, 'page');
};

/**
 * Visitors' conversations with the shared Agent, opened from its Share settings. Lands on the
 * newest visitor topic, with the visitors listed in the sidebar.
 */
export const AGENT_SHARE_VISITORS_URL = (agentId: string) => urlJoin('/agent', agentId, 'visitor');

/** A share visitor's run topic, opened read-only by the shared Agent's owner. */
export const AGENT_SHARE_VISITOR_TOPIC_URL = (agentId: string, topicId: string) =>
  urlJoin('/agent', agentId, 'visitor', topicId);

export const AGENT_PROFILE_URL = (agentId: string) => `/agent/${agentId}/profile`;

export const GROUP_CHAT_URL = (groupId: string) => `/group/${groupId}`;

export const GROUP_CHAT_TOPIC_URL = (groupId: string, topicId: string) =>
  urlJoin('/group', groupId, topicId);

/**
 * A Channel page. A thread link opens the thread as the page (`/threads/:threadId`); opening one
 * from a message instead shows it beside the Channel (`?thread=`). A project's Channel opens
 * inside the project so its sidebar stays in place.
 */
export const CHANNEL_URL = (
  channelId: string,
  threadId?: string | null,
  projectId?: string | null,
) => {
  const path = projectId ? `/project/${projectId}/channels/${channelId}` : `/channels/${channelId}`;
  return threadId ? `${path}/threads/${encodeURIComponent(threadId)}` : path;
};

export const LIBRARY_URL = (id: string) => urlJoin('/resource/library', id);

// Fixed product imagery is mirrored to the static origin; /app-images belongs to the App.
export const imageUrl = (filename: string) => `/static/app-images/${filename}`;

export const LOBE_URL_IMPORT_NAME = 'settings';

export const RELEASES_URL = urlJoin(GITHUB, 'releases');

export const mailTo = (email: string) => {
  const address = email.trim();
  return address ? (productLink(`mailto:${address}`) ?? '') : '';
};

export const AES_GCM_URL = 'https://datatracker.ietf.org/doc/html/draft-ietf-avt-srtp-aes-gcm-01';
export const BASE_PROVIDER_DOC_URL = urlJoin(GITHUB, 'blob/canary/docs/usage/providers');
export const CHANGELOG_URL = CHANGELOG_PATH;

/**
 * Download targets. There are no store builds (mobile is the web app itself,
 * per D-017), so the mobile/store entries stay empty and callers must hide
 * their buttons instead of linking back to the same site (QA U05).
 */
export const DOWNLOAD_URL = {
  android: '',
  default: RELEASES_URL,
  ios: '',
  mobile: '',
} as const;

export const channelDocUrl = (platform: string) => urlJoin(USAGE_DOCUMENTS, 'channels', platform);

export const discoverUrl = (type: string, identifier: string) =>
  urlJoin(APP_ORIGIN, 'marketplace', type, encodeURIComponent(identifier));
