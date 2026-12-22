import { expect, it } from 'vitest';

import { shouldUseOrgDrawer } from './orgDrawer';

it('replaces the persistent organization sidebar only in a narrow shell', () => {
  expect(shouldUseOrgDrawer('org', true)).toBe(true);
  expect(shouldUseOrgDrawer('org', false)).toBe(false);
  expect(shouldUseOrgDrawer('home', true)).toBe(false);
});
