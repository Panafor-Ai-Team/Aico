import { describe, expect, it } from 'vitest';

import { persistDisplayUnit, resolveInitialDisplayUnit } from './unit';

const memoryStorage = (initial: Record<string, string> = {}) => {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
};

describe('OrgWorkspace display unit persistence', () => {
  it('defaults managers (including team admins) to usd and persists toggling to pi', () => {
    const storage = memoryStorage();
    const key = 'org-display-unit:org-1:manager-1';

    expect(resolveInitialDisplayUnit(true, key, storage)).toBe('usd');
    expect(persistDisplayUnit(true, key, 'pi', storage)).toBe('pi');
    expect(resolveInitialDisplayUnit(true, key, storage)).toBe('pi');
    expect(persistDisplayUnit(true, key, 'usd', storage)).toBe('usd');
    expect(resolveInitialDisplayUnit(true, key, storage)).toBe('usd');
  });

  it('locks regular members to pi and ignores stored usd preferences or writes', () => {
    const key = 'org-display-unit:org-1:member-1';
    const storage = memoryStorage({ [key]: 'usd' });

    expect(resolveInitialDisplayUnit(false, key, storage)).toBe('pi');
    expect(persistDisplayUnit(false, key, 'usd', storage)).toBe('pi');
    expect(storage.getItem(key)).toBe('usd');
  });
});
