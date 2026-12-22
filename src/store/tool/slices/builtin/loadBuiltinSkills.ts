import type { BuiltinSkill } from '@lobechat/types';

import { type BuiltinSkillFilterContext, filterBuiltinSkills } from '@/helpers/skillFilters';

let loading: Promise<BuiltinSkill[]> | undefined;

const loadRawBuiltinSkills = async () => {
  loading ??= import('@lobechat/builtin-skills').then((m) => m.builtinSkills);
  try {
    return await loading;
  } catch (error) {
    loading = undefined;
    throw error;
  }
};

export const loadBuiltinSkills = async (context?: BuiltinSkillFilterContext) =>
  filterBuiltinSkills(await loadRawBuiltinSkills(), context);

export const loadBuiltinSkill = async (identifier: string, context?: BuiltinSkillFilterContext) =>
  (await loadBuiltinSkills(context)).find((skill) => skill.identifier === identifier);
