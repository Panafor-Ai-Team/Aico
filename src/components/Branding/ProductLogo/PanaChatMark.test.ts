import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { getPanaChatMarkPalette, PANACHAT_BRAND_COLORS } from './PanaChatMark';

const REPO_ROOT = path.resolve(__dirname, '../../../..');

describe('PanaChat brand mark & loading shells', () => {
  it('uses paper arches + amber core on dark surfaces and single-color ink on light surfaces', () => {
    expect(getPanaChatMarkPalette('mark-dark')).toEqual({
      arch: PANACHAT_BRAND_COLORS.paper,
      core: PANACHAT_BRAND_COLORS.amber,
    });
    expect(getPanaChatMarkPalette('mark-light')).toEqual({
      arch: PANACHAT_BRAND_COLORS.ink,
      core: PANACHAT_BRAND_COLORS.ink,
    });
    expect(getPanaChatMarkPalette('mono')).toEqual({
      arch: 'currentColor',
      core: 'currentColor',
    });
    expect(getPanaChatMarkPalette('tile')).toEqual({
      arch: PANACHAT_BRAND_COLORS.ink,
      core: PANACHAT_BRAND_COLORS.ink,
    });
  });

  it.each([
    'index.html',
    'index.mobile.html',
    'apps/desktop/index.html',
    'apps/desktop/popup.html',
  ])(
    '%s ships the inline PanaChat vector mark loading screen without legacy Aico/phoenix references',
    (file) => {
      const html = readFileSync(path.join(REPO_ROOT, file), 'utf8');

      expect(html).toContain('id="loading-screen"');
      expect(html).toContain('id="loading-wordmark"');
      expect(html).toContain('M26 214 V136 A102 102 0 0 1 230 136 V214');
      expect(html).toContain('prefers-reduced-motion: reduce');
      expect(html).not.toContain('alt="Aico"');
    },
  );
});
