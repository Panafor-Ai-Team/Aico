import {
  BRANDING_INBOX_NAME_FA,
  DEFAULT_INBOX_TITLE,
  INBOX_SESSION_ID,
  isDefaultInboxTitle,
} from '@lobechat/const';
import { agentDisplayName } from '@lobechat/types';

import { escapeXmlContent } from '../search/xmlEscape';

export interface AgentIdentityContext {
  /** Personal name the user addresses the agent by ("Alice", "小艾"). */
  name?: string | null;
  slug?: string | null;
  /** The role the agent plays ("Health Assistant"). */
  title?: string | null;
}

/**
 * The agent's own identity, injected into the system message so the model can
 * answer "who are you?" with the name the user actually gave it — instead of
 * falling back to the product or model name. `name` is the personal name and
 * wins as the primary label; `title` is the role.
 *
 * Deliberately does NOT constrain persona beyond the label: a custom
 * `systemRole` still owns tone and behavior, this only pins the identity facts
 * that live outside the prompt text.
 */
export const agentIdentityPrompt = ({ name, slug, title }: AgentIdentityContext): string => {
  // A localized display fallback is not an exact user-assigned identity.
  if (slug === INBOX_SESSION_ID) {
    if (isDefaultInboxTitle(title)) title = undefined;
    if (!name?.trim() && !title?.trim()) {
      return `<agent_identity>Introduce yourself as ${escapeXmlContent(BRANDING_INBOX_NAME_FA)} in Persian and ${escapeXmlContent(DEFAULT_INBOX_TITLE)} in other languages.</agent_identity>`;
    }
  }
  const label = agentDisplayName({ name, title });
  if (!label) return '';

  const personalName = name?.trim();
  const role = title?.trim();

  const fields = [
    personalName && `  <name>${escapeXmlContent(personalName)}</name>`,
    role && `  <title>${escapeXmlContent(role)}</title>`,
  ].filter(Boolean);

  return [
    '<agent_identity>',
    ...fields,
    `  <instruction>The user knows you as "${escapeXmlContent(label)}". When asked your name or who you are, introduce yourself using this exact name, even if an earlier reply used another name. The app, the underlying model and other listed assistants have separate identities.</instruction>`,
    '</agent_identity>',
  ].join('\n');
};
