import { APP_ORIGIN, productLink } from '@lobechat/const/url';

export const getSkillInstructionsUrl = (identifier: string) => {
  const marketBaseUrl = productLink(window.__SERVER_CONFIG__?.clientEnv?.marketSkillInstallBaseUrl);
  const id = encodeURIComponent(identifier);

  return marketBaseUrl
    ? `${marketBaseUrl.replace(/\/+$/, '')}/s/skills/${id}`
    : `${APP_ORIGIN}/marketplace/skill/${id}`;
};

export const getSkillInstallPrompt = (identifier: string) => {
  const url = getSkillInstructionsUrl(identifier);
  const action = url.startsWith(`${APP_ORIGIN}/marketplace/skill/`)
    ? `Use importFromMarket with identifier ${JSON.stringify(identifier)} to install this skill (${url}).`
    : `Fetch ${url} and follow the installation instructions.`;

  return `${action} Then read the installed SKILL.md and follow its instructions to complete the task.`;
};
