import { COMPOSIO_APP_TYPES, type ComposioAppType } from '@lobechat/const';

import type { AgentTemplate } from '@/types/agentTemplate';

import { interestsToCategoryHints } from '../../interestCategoryMap';
import { getTemplatesByCategoryPriority } from '../AgentPickerStep/templatePriority';

export type PanayarRecKind = 'agent' | 'connection' | 'skill';

export interface PanayarSkillCandidate {
  description?: string | null;
  identifier: string;
  name: string;
}

export interface PanayarRecommendationItem {
  appSlug?: string;
  description: string;
  id: string;
  /** Real Composio identifier or real skill identifier when kind !== 'agent'. */
  identifier?: string;
  kind: PanayarRecKind;
  /** Real marketplace template ID when kind === 'agent'. */
  templateId?: string;
  title: string;
}

export type PanayarDomain = 'coding' | 'marketing' | 'research' | 'sales';

export const inferPanayarDomain = (text: string): PanayarDomain => {
  const hay = text.toLowerCase();
  if (/کد|برنامه|فنی|توسعه|code|dev|engineer|debug|program|github|coding/.test(hay)) {
    return 'coding';
  }
  if (/فروش|فروشگاه|مشتری|کسب|تجارت|sales|store|shop|business|crm/.test(hay)) {
    return 'sales';
  }
  if (/پژوهش|دانشجو|یادگیری|تحقیق|خلاصه|research|study|student|education|learn/.test(hay)) {
    return 'research';
  }
  return 'marketing';
};

const INTERNAL_SKILL_IDS = new Set([
  'acceptance',
  'lobe-acceptance',
  'panayar-personalization',
]);

const DOMAIN_COMPOSIO_PREFERENCES: Record<PanayarDomain, readonly string[]> = {
  coding: ['jira', 'slack', 'confluence', 'supabase'],
  marketing: ['google-docs', 'figma', 'youtube', 'google-drive'],
  research: ['google-drive', 'google-docs', 'google-sheets'],
  sales: ['gmail', 'hubspot', 'salesforce', 'google-calendar'],
};

const pickComposioApp = (domain: PanayarDomain): ComposioAppType | undefined => {
  const preferred = DOMAIN_COMPOSIO_PREFERENCES[domain];
  for (const identifier of preferred) {
    const match = COMPOSIO_APP_TYPES.find((app) => app.identifier === identifier);
    if (match) return match;
  }
  return COMPOSIO_APP_TYPES[0];
};

const pickRealSkill = (
  skills: readonly PanayarSkillCandidate[],
  domain: PanayarDomain,
): PanayarSkillCandidate | undefined => {
  const eligible = skills.filter(
    (skill) => skill.identifier && !INTERNAL_SKILL_IDS.has(skill.identifier.toLowerCase()),
  );
  if (eligible.length === 0) return undefined;

  const domainPattern: Record<PanayarDomain, RegExp> = {
    coding: /code|dev|debug|artifact|browser|git/i,
    marketing: /write|copy|artifact|content|design|doc/i,
    research: /research|browser|doc|note|summary|web/i,
    sales: /mail|sales|doc|artifact|crm|brief/i,
  };

  return (
    eligible.find((skill) =>
      domainPattern[domain].test(`${skill.identifier} ${skill.name} ${skill.description ?? ''}`),
    ) ?? eligible[0]
  );
};

export interface BuildPanayarRecommendationsParams {
  answers: readonly string[];
  connectionsEnabled: boolean;
  interests: readonly string[];
  skills?: readonly PanayarSkillCandidate[];
  templates?: readonly AgentTemplate[];
}

/**
 * Builds strictly real, actionable recommendations backed by live catalog data:
 * - Agent: backed by a real marketplace `AgentTemplate` (installed via `installMarketplaceAgents`).
 * - Skill: backed by a real workspace/builtin skill identifier (bound via `toggleInboxAgentDefaultPlugin`).
 * - Connection: backed by a real `COMPOSIO_APP_TYPES` entry (connected via `useComposioServerActions`) when enabled.
 * Never returns placeholder or stub recommendations.
 */
export const buildPanayarRecommendations = ({
  answers,
  connectionsEnabled,
  interests,
  skills = [],
  templates = [],
}: BuildPanayarRecommendationsParams): PanayarRecommendationItem[] => {
  const domain = inferPanayarDomain([...answers, ...interests].join(' '));
  const items: PanayarRecommendationItem[] = [];

  // 1. Real marketplace Agent matched via canonical interest category priority
  const categoryHints = interestsToCategoryHints([...interests]);
  const orderedTemplates = getTemplatesByCategoryPriority([...templates], categoryHints);
  const topTemplate = orderedTemplates[0];
  if (topTemplate) {
    items.push({
      description: topTemplate.description?.trim() || '',
      id: `rec-agent-${topTemplate.id}`,
      kind: 'agent',
      templateId: topTemplate.id,
      title: topTemplate.title?.trim() || topTemplate.id,
    });
  }

  // 2. Real workspace / builtin Skill
  const topSkill = pickRealSkill(skills, domain);
  if (topSkill) {
    items.push({
      description: topSkill.description?.trim() || '',
      id: `rec-skill-${topSkill.identifier}`,
      identifier: topSkill.identifier,
      kind: 'skill',
      title: topSkill.name?.trim() || topSkill.identifier,
    });
  }

  // 3. Real Composio Connection (only when workspace Composio is enabled)
  if (connectionsEnabled) {
    const app = pickComposioApp(domain);
    if (app) {
      items.push({
        appSlug: app.appSlug,
        description: app.description?.trim() || app.label,
        id: `rec-conn-${app.identifier}`,
        identifier: app.identifier,
        kind: 'connection',
        title: app.label,
      });
    }
  }

  return items;
};
