// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { previewMode } from './select-mode.mjs';

const draft = { draft: true, forceFull: false, sameRepo: true };
const ui = ['src/features/OrgWorkspace/Overview.tsx', 'panachat-docs/status.md'];

describe('PR preview mode', () => {
  it('rebuilds the web and mobile UI for internal drafts', () => {
    expect(previewMode(ui, draft)).toBe('fast');
    expect(previewMode(['src/routes/(mobile)/index.tsx'], draft)).toBe('fast');
  });
  it.each([
    'Dockerfile',
    'apps/server/src/index.ts',
    'src/app/page.tsx',
    'packages/database/schema.ts',
    'package.json',
    'src/routes/auth/index.tsx',
    'src/features/Auth/SignIn/index.tsx',
    'src/components/BootErrorBoundary/index.tsx',
    'src/features/Conversation/index.tsx',
    '.github/workflows/preview.yml',
    'src/features/OrgWorkspace/a\nb.ts',
  ])('requires the full image for %s', (path) => {
    expect(previewMode([...ui, path], draft)).toBe('full');
  });
  it('defaults to full for empty, forced, external and ready-for-review builds', () => {
    expect(previewMode([], draft)).toBe('full');
    expect(previewMode(ui, { ...draft, forceFull: true })).toBe('full');
    expect(previewMode(ui, { ...draft, sameRepo: false })).toBe('full');
    expect(previewMode(ui, { ...draft, draft: false })).toBe('full');
  });
});
