import { BRANDING_NAME, BRANDING_SHORT_NAME } from '@lobechat/business-const';

// Translate legacy first-party labels for display only, never for verification badges.
export const formatSkillAuthor = (author?: string) => {
  if (!author) return author;
  if (author === 'Lobe') return BRANDING_SHORT_NAME;
  if (author === 'LobeChat' || author === 'LobeHub') return BRANDING_NAME;
  if (author === 'LobeHub Market') return `${BRANDING_NAME} Market`;
  return author;
};
