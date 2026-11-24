import { describe, expect, it } from 'vitest';

import { SkillStoreManifest } from './manifest';
import { SkillStoreApiName } from './types';

describe('Skill Store import guidance', () => {
  it('offers an actionable repair for a failed import and waits for approval', () => {
    const prompt = SkillStoreManifest.systemRole;

    expect(prompt).toMatch(/import fails.*reason returned by the tool/i);
    expect(prompt).toMatch(/offer to.*description.*retry the import/i);
    expect(prompt).toMatch(/approval before editing/i);
    expect(prompt).toMatch(/successful import result/i);
  });

  it.each([SkillStoreApiName.importSkill, SkillStoreApiName.importFromMarket])(
    'retains installation confirmation for %s when retrying',
    (name) => {
      expect(SkillStoreManifest.api.find((api) => api.name === name)?.humanIntervention).toBe(
        'required',
      );
    },
  );
});
