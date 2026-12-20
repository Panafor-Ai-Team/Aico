import { getLocalizedBrandingInboxName, isPersianBrandingLocale } from '@lobechat/business-const';
import { DEFAULT_INBOX_TITLE, INBOX_SESSION_ID } from '@lobechat/const';

// Both chat bundles are already available synchronously at SPA startup.
import fa from '@/../locales/fa-IR/chat.json';
import en from '@/locales/default/chat';

const starters = {
  apiPlatformEngineer: '/avatars/api-developer.png',
  codeReviewer: '/avatars/code-reviewer.png',
  databaseOptimizer: '/avatars/database-engineer.png',
  frontendDeveloper: '/avatars/frontend-engineer.png',
  seniorDeveloper: '/avatars/pair-programmer.png',
  softwareArchitect: '/avatars/software-architect.png',
  trendResearcher: '/avatars/market-researcher.png',
} as const;

const starterKeys = Object.keys(starters) as (keyof typeof starters)[];

interface Profile {
  avatar?: unknown;
  description?: string | null;
  name?: string | null;
  slug?: string | null;
  title?: string | null;
}

/** Translate only untouched defaults. Existing copies have user-generated slugs. */
export const localizeAgentProfile = <T extends Profile>(
  profile: T,
  locale?: string,
  isInbox = false,
): T => {
  if (!isPersianBrandingLocale(locale)) return profile;

  if (isInbox || profile.slug === INBOX_SESSION_ID) {
    const title = getLocalizedBrandingInboxName(locale);
    return {
      ...profile,
      description:
        !profile.description || profile.description === en['inbox.desc']
          ? fa['inbox.desc']
          : profile.description,
      name: profile.name === DEFAULT_INBOX_TITLE ? title : profile.name,
      title: !profile.title || profile.title === DEFAULT_INBOX_TITLE ? title : profile.title,
    };
  }

  // The original portrait identifies a copy even after one field was edited.
  // The full original description also identifies copies with custom portraits.
  const key = starterKeys.find(
    (id) =>
      profile.description === en[`starterAgent.${id}.description`] ||
      profile.avatar === starters[id],
  );
  if (!key) return profile;

  const titleKey = `starterAgent.${key}.title` as const;
  const descriptionKey = `starterAgent.${key}.description` as const;
  return {
    ...profile,
    description:
      profile.description === en[descriptionKey] ? fa[descriptionKey] : profile.description,
    name: profile.name === en[titleKey] ? fa[titleKey] : profile.name,
    title: profile.title === en[titleKey] ? fa[titleKey] : profile.title,
  };
};
