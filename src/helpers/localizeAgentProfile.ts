import { getLocalizedBrandingInboxName, isPersianBrandingLocale } from '@lobechat/business-const';
import { INBOX_SESSION_ID, isDefaultInboxTitle } from '@lobechat/const';

// Both chat bundles are already available synchronously at SPA startup.
import fa from '@/../locales/fa-IR/chat.json';
import en from '@/locales/default/chat';

const starters = {
  apiPlatformEngineer: '/avatars/api-developer.png',
  codeReviewer: '/avatars/code-reviewer.png',
  dailyPlanner: '/avatars/software-architect.png',
  databaseOptimizer: '/avatars/database-engineer.png',
  decisionHelper: '/avatars/database-engineer.png',
  frontendDeveloper: '/avatars/frontend-engineer.png',
  ideaGenerator: '/avatars/market-researcher.png',
  personalTutor: '/avatars/pair-programmer.png',
  seniorDeveloper: '/avatars/pair-programmer.png',
  softwareArchitect: '/avatars/software-architect.png',
  summarizer: '/avatars/code-reviewer.png',
  translator: '/avatars/api-developer.png',
  trendResearcher: '/avatars/market-researcher.png',
  writingAssistant: '/avatars/frontend-engineer.png',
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
  { inboxDescription, isInbox }: { inboxDescription?: string; isInbox?: boolean } = {},
): T => {
  const persian = isPersianBrandingLocale(locale);
  if (isInbox || profile.slug === INBOX_SESSION_ID) {
    const title = getLocalizedBrandingInboxName(locale);
    return {
      ...profile,
      description:
        !profile.description || profile.description === en['inbox.desc']
          ? (inboxDescription ?? (persian ? fa : en)['inbox.desc'])
          : profile.description,
      title: !profile.title || isDefaultInboxTitle(profile.title) ? title : profile.title,
    };
  }

  if (!persian) return profile;

  // Two generations share the same portraits. A description identifies the
  // original even after an avatar edit. Otherwise also require a matching title.
  const key =
    starterKeys.find((id) => profile.description === en[`starterAgent.${id}.description`]) ??
    starterKeys.find((id) => {
      const title = en[`starterAgent.${id}.title`];
      return profile.avatar === starters[id] && (profile.title === title || profile.name === title);
    });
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
