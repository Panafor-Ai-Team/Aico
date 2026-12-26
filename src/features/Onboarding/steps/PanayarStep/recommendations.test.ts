import { describe, expect, it } from 'vitest';

import type { AgentTemplate } from '@/types/agentTemplate';

import { buildPanayarRecommendations, inferPanayarDomain } from './recommendations';

const SAMPLE_TEMPLATES: AgentTemplate[] = [
  {
    avatar: '💻',
    category: 'programming',
    description: 'Helps triage bugs and review pull requests',
    id: 'tpl-code-review',
    title: 'Code Review Assistant',
  } as AgentTemplate,
  {
    avatar: '📣',
    category: 'marketing',
    description: 'Writes social captions and campaign briefs',
    id: 'tpl-marketing',
    title: 'Campaign Writer',
  } as AgentTemplate,
];

describe('Panayar recommendations', () => {
  it('infers domain from Persian and English answers', () => {
    expect(inferPanayarDomain('برنامه‌نویس و بررسی کد')).toBe('coding');
    expect(inferPanayarDomain('فروشگاه آنلاین و پاسخ مشتری')).toBe('sales');
    expect(inferPanayarDomain('Student summarizing research papers')).toBe('research');
    expect(inferPanayarDomain('Marketing campaign captions')).toBe('marketing');
  });

  it('returns strictly real agent, skill, and connection items backed by live catalog data', () => {
    const items = buildPanayarRecommendations({
      answers: ['Software Engineer', 'Debugging & code review'],
      connectionsEnabled: true,
      interests: ['coding'],
      skills: [
        { description: 'Internal test skill', identifier: 'acceptance', name: 'Acceptance' },
        {
          description: 'Interactive code and artifact creation',
          identifier: 'lobe-artifacts',
          name: 'Artifacts',
        },
      ],
      templates: SAMPLE_TEMPLATES,
    });

    expect(items.map((item) => item.kind)).toEqual(['agent', 'skill', 'connection']);
    expect(items[0]).toMatchObject({
      kind: 'agent',
      templateId: 'tpl-code-review',
      title: 'Code Review Assistant',
    });
    expect(items[1]).toMatchObject({
      identifier: 'lobe-artifacts',
      kind: 'skill',
      title: 'Artifacts',
    });
    expect(items[2]).toMatchObject({
      kind: 'connection',
    });
    expect(items[2].identifier).toBeTruthy();
    expect(items[2].appSlug).toBeTruthy();
  });

  it('omits recommendations that have no real backing data or when connections are disabled', () => {
    const items = buildPanayarRecommendations({
      answers: ['Marketing Lead'],
      connectionsEnabled: false,
      interests: ['marketing'],
      skills: [
        { description: 'Internal', identifier: 'panayar-personalization', name: 'Internal' },
      ],
      templates: [],
    });

    expect(items).toEqual([]);
  });
});
