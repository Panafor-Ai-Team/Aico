// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';

it('exports both normalized shells with the new bundles and rejects a missing mobile build', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'preview-templates-'));
  try {
    for (const dir of [
      'scripts',
      'dist/desktop',
      'dist/mobile',
      'src/app/spa/[variants]/[[...path]]',
    ]) {
      mkdirSync(path.join(root, dir), { recursive: true });
    }
    for (const file of [
      'generateSpaTemplates.mts',
      'generateSpaTemplatesCore.ts',
      'spaHtmlPaths.ts',
    ]) {
      copyFileSync(path.join(import.meta.dirname, '..', file), path.join(root, 'scripts', file));
    }
    const out = path.join(root, 'templates');
    const generate = () =>
      execFileSync(process.execPath, ['scripts/generateSpaTemplates.mts'], {
        cwd: root,
        env: { PREVIEW_TEMPLATE_DIR: out },
        stdio: 'pipe',
      });
    writeFileSync(
      path.join(root, 'dist/desktop/index.html'),
      '/_spa/app-icons/icon.svg /_spa/assets/new.js',
    );
    expect(generate).toThrow(/requires a mobile build/);
    writeFileSync(path.join(root, 'dist/mobile/index.mobile.html'), '/_spa/assets/new-mobile.js');
    generate();
    expect(readFileSync(path.join(out, 'desktop.html'), 'utf8')).toBe(
      '/app-icons/icon.svg /_spa/assets/new.js',
    );
    expect(readFileSync(path.join(out, 'mobile.html'), 'utf8')).toBe('/_spa/assets/new-mobile.js');
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
