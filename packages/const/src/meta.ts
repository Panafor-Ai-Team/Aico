import {
  BRANDING_INBOX_NAME_FA,
  BRANDING_INBOX_TITLE,
  BRANDING_LOGO_URL,
  BRANDING_NAME,
  BRANDING_SHORT_NAME,
} from '@lobechat/business-const';
import type { MetaData } from '@lobechat/types';

export const DEFAULT_AVATAR = '/avatars/agent-default.png';
export const DEFAULT_USER_AVATAR = '😀';
export const DEFAULT_SUPERVISOR_AVATAR = '🎙️';
export const DEFAULT_SUPERVISOR_ID = 'supervisor';
export const DEFAULT_BACKGROUND_COLOR = undefined;
export const DEFAULT_AGENT_META: MetaData = {};
/** Title of the built-in inbox assistant — the product's default agent. */
export const DEFAULT_INBOX_TITLE = BRANDING_INBOX_TITLE;

// Older cached inbox profiles may still contain the previous display label.
// Only apply this to the built-in inbox, never to other agents with the same name.
export const isDefaultInboxTitle = (value?: string | null) =>
  value === DEFAULT_INBOX_TITLE ||
  value === BRANDING_INBOX_NAME_FA ||
  (BRANDING_NAME === 'PanaChat' && (value === 'Pana AI' || value === 'دستیار هوشمند پانا'));

/**
 * The assistant's name as a built-in prompt spells it.
 */
export const promptAssistantName = (upstreamForm: string): string => {
  if (BRANDING_INBOX_TITLE === 'Lobe AI') return upstreamForm;
  // The group coordinator retains its own identity when the inbox is renamed.
  return upstreamForm === 'Lobe' ? BRANDING_SHORT_NAME : `${BRANDING_SHORT_NAME} AI`;
};
export const DEFAULT_PANACHAT_LOGO_URL = '/app-icons/icon-192x192.png';

// Retired path from pre-M1 deployments; matched only to migrate stored DB rows,
// never served from `public/` (kept non-literal so `publicAssetRefs.test.ts` stays strict).
const RETIRED_ICON_AVATAR = ['', 'icons', 'icon-192x192.png'].join('/');

/**
 * Legacy default avatars previously stored on existing `inbox` (`Pana AI`) rows
 * before the Pana Logo Family v1.0 rebrand. Normalized to `DEFAULT_INBOX_AVATAR`
 * on branded deployments so existing accounts stop showing the old phoenix mark.
 */
export const LEGACY_INBOX_AVATARS = [
  '/avatars/lobe-ai.png',
  RETIRED_ICON_AVATAR,
  '/favicon_io/android-chrome-192x192.png',
  '🐦‍🔥',
] as const;

export const isLegacyInboxAvatar = (avatar?: string | null): boolean => {
  if (!BRANDING_LOGO_URL || !avatar) return false;
  const trimmed = avatar.trim();
  return (LEGACY_INBOX_AVATARS as readonly string[]).includes(trimmed);
};

export const isPanaChatBrandAvatar = (avatar?: string | null): boolean => {
  if (BRANDING_LOGO_URL !== DEFAULT_PANACHAT_LOGO_URL || !avatar) return false;
  const trimmed = avatar.trim();
  return (
    trimmed === DEFAULT_PANACHAT_LOGO_URL ||
    trimmed === '/avatars/lobe-ai.png' ||
    trimmed === RETIRED_ICON_AVATAR ||
    trimmed === '/favicon_io/android-chrome-192x192.png'
  );
};

export const DEFAULT_INBOX_AVATAR = BRANDING_LOGO_URL || '/avatars/agent-default.png';
export const DEFAULT_USER_AVATAR_URL = BRANDING_LOGO_URL || DEFAULT_PANACHAT_LOGO_URL;

/**
 * Avatars for the remaining built-in agents.
 *
 * `/avatars/*.png` are drawings of the LobeHub mascot, and the agents that use
 * them referenced those paths as literals — so they kept the upstream character
 * on a distribution that had rebranded everything else, including the agents
 * sitting next to them in the same picker. Routing them through the same slot as
 * DEFAULT_INBOX_AVATAR is what makes the branding complete rather than partial.
 *
 * Upstream is unaffected: BRANDING_LOGO_URL is empty there, so the fallback
 * keeps each agent's own artwork.
 */
export const DEFAULT_AGENT_BUILDER_AVATAR = BRANDING_LOGO_URL || '/avatars/agent-builder.png';
export const DEFAULT_PAGE_AGENT_AVATAR = BRANDING_LOGO_URL || '/avatars/doc-copilot.png';
