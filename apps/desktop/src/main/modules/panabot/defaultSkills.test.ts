import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PANABOT_SKILLS,
  resolveInvokedSkills,
  skillSlug,
} from '~common/panabot/defaultSkills';

describe('default PanaBot skills and $skill invocation', () => {
  it('provides localized default skills with unique kebab-case slugs', () => {
    expect(DEFAULT_PANABOT_SKILLS.length).toBeGreaterThanOrEqual(6);
    const slugs = new Set(DEFAULT_PANABOT_SKILLS.map((skill) => skill.slug));
    expect(slugs.size).toBe(DEFAULT_PANABOT_SKILLS.length);
    for (const skill of DEFAULT_PANABOT_SKILLS) {
      expect(skill.slug).toMatch(/^[a-z0-9-]+$/u);
      expect(skill.name.en.trim()).toBeTruthy();
      expect(skill.name.fa.trim()).toBeTruthy();
      expect(skill.name.fr.trim()).toBeTruthy();
      expect(skill.description.fa.trim()).toBeTruthy();
      expect(skill.content.trim().length).toBeGreaterThan(40);
    }
  });

  it('resolves built-in and custom $skills, prefers custom overrides, and ignores currency amounts', () => {
    const customSkills = [
      {
        botIds: ['bot-1'],
        content: 'Custom research playbook',
        id: 'skill-custom-1',
        name: 'Web Research',
        revision: 1,
      },
      {
        botIds: ['bot-2'],
        content: 'Invoice audit checklist',
        id: 'skill-custom-2',
        name: 'Invoice Audit',
        revision: 1,
      },
    ];

    expect(skillSlug('Invoice Audit')).toBe('invoice-audit');

    // Currency $100 does not trigger any skill
    expect(resolveInvokedSkills('Total budget is $100 USD', customSkills)).toEqual([]);

    // Invoking built-in skill without custom override
    const builtIn = resolveInvokedSkills('Please use $file-analyst on sales.csv', customSkills);
    expect(builtIn.map((s) => s.slug)).toEqual(['file-analyst']);

    // Invoking custom skill overrides built-in of same slug when not already assigned
    const overridden = resolveInvokedSkills('Run $web-research and $invoice-audit', customSkills);
    expect(overridden).toEqual([
      { content: 'Custom research playbook', name: 'Web Research', slug: 'web-research' },
      { content: 'Invoice audit checklist', name: 'Invoice Audit', slug: 'invoice-audit' },
    ]);

    // Skips custom skill already assigned to the bot (already included in run.instructions)
    // and does not fall back to injecting the built-in skill of the same overridden slug.
    const deduped = resolveInvokedSkills(
      'Run $web-research and $visual-report',
      customSkills,
      new Set(['skill-custom-1']),
    );
    expect(deduped.map((s) => s.slug)).toEqual(['visual-report']);
  });
});
