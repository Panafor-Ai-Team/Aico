import type { AgentTemplate } from '@/types/agentTemplate';

export type PanayarRecKind = 'agent' | 'connection' | 'skill';

export interface PanayarRecommendationItem {
  id: string;
  kind: PanayarRecKind;
  subtitleKey: string;
  /** Optional real marketplace template ID when a matching template is loaded. */
  templateId?: string;
  titleKey: string;
  /** Direct template title override when backed by a real marketplace template. */
  titleOverride?: string;
  subtitleOverride?: string;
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

const DOMAIN_TEMPLATE_CATEGORIES: Record<PanayarDomain, readonly string[]> = {
  coding: ['programming', 'developer', 'coding'],
  marketing: ['marketing', 'copywriting', 'writing', 'content'],
  research: ['academic', 'education', 'research'],
  sales: ['business', 'sales', 'productivity'],
};

export interface BuildPanayarRecommendationsParams {
  answers: readonly string[];
  connectionsEnabled: boolean;
  interests: readonly string[];
  templates?: readonly AgentTemplate[];
}

export const buildPanayarRecommendations = ({
  answers,
  connectionsEnabled,
  interests,
  templates = [],
}: BuildPanayarRecommendationsParams): PanayarRecommendationItem[] => {
  const domain = inferPanayarDomain([...answers, ...interests].join(' '));
  const preferredCategories = DOMAIN_TEMPLATE_CATEGORIES[domain];

  const matchedTemplate = templates.find((tpl) =>
    preferredCategories.includes(String(tpl.category).toLowerCase()),
  );

  const items: PanayarRecommendationItem[] = [
    {
      id: `rec-agent-${domain}`,
      kind: 'agent',
      subtitleKey: `panayar.recommendations.${domain}.agentSub`,
      subtitleOverride: matchedTemplate?.description?.trim() || undefined,
      templateId: matchedTemplate?.id,
      titleKey: `panayar.recommendations.${domain}.agentTitle`,
      titleOverride: matchedTemplate?.title?.trim() || undefined,
    },
    {
      id: `rec-skill-${domain}`,
      kind: 'skill',
      subtitleKey: `panayar.recommendations.${domain}.skillSub`,
      titleKey: `panayar.recommendations.${domain}.skillTitle`,
    },
  ];

  if (connectionsEnabled) {
    items.push({
      id: `rec-conn-${domain}`,
      kind: 'connection',
      subtitleKey: `panayar.recommendations.${domain}.connSub`,
      titleKey: `panayar.recommendations.${domain}.connTitle`,
    });
  }

  return items;
};
