import {
  BRANDING_INBOX_NAME,
  BRANDING_INBOX_NAME_FA,
  BRANDING_NAME,
  BRANDING_NAME_FA,
} from '@lobechat/business-const';
import { describe, expect, it } from 'vitest';

import { builtinSkills } from '../index';
import { builtinSkillManifests } from '../manifests';
import { PanayarPersonalizationIdentifier, PanayarPersonalizationSkill } from './index';
import { PanayarPersonalizationManifest } from './manifest';

describe('PanayarPersonalizationSkill', () => {
  it('registers in both builtinSkills and builtinSkillManifests with no extra references', () => {
    expect(builtinSkills.some((s) => s.identifier === PanayarPersonalizationIdentifier)).toBe(true);
    expect(
      builtinSkillManifests.some((s) => s.identifier === PanayarPersonalizationIdentifier),
    ).toBe(true);
    expect(PanayarPersonalizationSkill.resources).toBeUndefined();
    expect(PanayarPersonalizationManifest.name).toBe('panayar-personalization');
  });

  it('interpolates branding names cleanly with no unresolved template placeholders', () => {
    expect(PanayarPersonalizationSkill.content).toContain(BRANDING_NAME);
    expect(PanayarPersonalizationSkill.content).toContain(BRANDING_NAME_FA);
    expect(PanayarPersonalizationSkill.content).toContain(BRANDING_INBOX_NAME);
    expect(PanayarPersonalizationSkill.content).toContain(BRANDING_INBOX_NAME_FA);
    expect(PanayarPersonalizationSkill.content).not.toMatch(/\{\{[^}]+\}\}/);
  });

  it('includes bilingual activation triggers and negative-trigger boundaries in description', () => {
    const desc = PanayarPersonalizationManifest.description;
    expect(desc).toContain('ACTIVATE on the first message');
    expect(desc).toContain('DO NOT activate');
    expect(desc).toContain('به چه دردی می‌خوره؟');
    expect(desc).not.toMatch(/\bLobeHub\b|\bLobeChat\b/i);
  });

  it('lists all seven D-041 everyday starter assistants with exact English and Persian titles', () => {
    const expectedPairs: ReadonlyArray<[string, string]> = [
      ['Writing Assistant', 'دستیار نویسندگی'],
      ['Translator', 'مترجم'],
      ['Personal Tutor', 'معلم خصوصی'],
      ['Summarizer', 'خلاصه‌ساز'],
      ['Daily Planner', 'برنامه‌ریز روزانه'],
      ['Idea Generator', 'ایده‌پرداز'],
      ['Decision Helper', 'دستیار تصمیم‌گیری'],
    ];

    for (const [en, fa] of expectedPairs) {
      expect(PanayarPersonalizationSkill.content).toContain(en);
      expect(PanayarPersonalizationSkill.content).toContain(fa);
    }
  });

  it('enforces searchSkill limits, Persian-to-English query translation, and confirmation-gated installs', () => {
    const { content } = PanayarPersonalizationSkill;
    expect(content).toContain('at most 1');
    expect(content).toContain('pageSize: 5');
    expect(content).toContain("sort: 'relevance'");
    expect(content).toContain('فتوشاپ');
    expect(content).toContain('photoshop');
    expect(content).toContain('available to install from Skill Store');
    expect(content).toContain('importFromMarket');
  });

  it('includes all five audit guardrails (memory dedupe, exit paths, D-031/platform/org, D-035, D-040)', () => {
    const { content } = PanayarPersonalizationSkill;
    expect(content).toContain('<user_memory>');
    expect(content).toContain('addIdentityMemory');
    expect(content).toContain('addPreferenceMemory');
    expect(content).toContain('do not create duplicate entries');
    expect(content).toContain('Decline or topic pivot');
    expect(content).toContain('Skipped or cancelled `askUserQuestion`');
    expect(content).toContain('D-031');
    expect(content).toContain('D-035');
    expect(content).toContain('D-040');
  });
});
