import { describe, expect, it } from 'vitest';

import { compareShape } from './orgRestoreComparison';

describe('organization restore boundary', () => {
  const original = new Map([
    ['id', 'text'],
    ['org_id', 'text'],
  ]);
  const upgraded = new Map([...original, ['membership_generation', 'integer'] as const]);
  it('permits only the specific expansion on an upgrade', () => {
    expect(compareShape('organization_members', original, upgraded, true)).toEqual([
      'membership_generation',
    ]);
    expect(() => compareShape('organization_members', original, upgraded, false)).toThrow();
    expect(() => compareShape('users', original, upgraded, true)).toThrow();
    expect(compareShape('organization_members', upgraded, upgraded, false)).toEqual([]);
  });
  it('rejects missing, renamed or retyped fields even when the column count matches', () => {
    for (const bad of [
      new Map(),
      new Map([
        ['id', 'text'],
        ['org_id', 'integer'],
      ]),
      new Map([
        ['id', 'text'],
        ['organization', 'text'],
      ]),
    ]) {
      expect(() => compareShape('organization_members', original, bad, false)).toThrow();
    }
  });
});
