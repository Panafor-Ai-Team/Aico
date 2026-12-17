import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  getPanaChatMarkPalette,
  PANACHAT_BRAND_COLORS,
  resolvePanaChatMarkVariant,
} from './PanaChatMark';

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
    expect(resolvePanaChatMarkVariant(true, 'flat')).toBe('mark-dark');
    expect(resolvePanaChatMarkVariant(true, '3d')).toBe('mark-dark');
    expect(resolvePanaChatMarkVariant(true, 'combine')).toBe('mark-dark');
    expect(resolvePanaChatMarkVariant(true)).toBe('mark-dark');
    expect(resolvePanaChatMarkVariant(false, 'flat')).toBe('mark-light');
    expect(resolvePanaChatMarkVariant(false)).toBe('mark-light');
    expect(resolvePanaChatMarkVariant(true, 'mono')).toBe('mono');
    expect(resolvePanaChatMarkVariant(false, 'mono')).toBe('mono');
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

  it('uses panachat-mark-dark in dark mode for favicon.svg and replaces the legacy phoenix lobe-ai avatar', () => {
    const faviconSvg = readFileSync(path.join(REPO_ROOT, 'public/favicon.svg'), 'utf8');
    expect(faviconSvg).toContain('prefers-color-scheme:dark');
    expect(faviconSvg).toContain(PANACHAT_BRAND_COLORS.paper);
    expect(faviconSvg).toContain(PANACHAT_BRAND_COLORS.amber);

    const lobeAiAvatar = readFileSync(path.join(REPO_ROOT, 'public/avatars/lobe-ai.png'));
    const appIcon512 = readFileSync(path.join(REPO_ROOT, 'public/app-icons/icon-512x512.png'));
    expect(lobeAiAvatar.equals(appIcon512)).toBe(true);

    const desktopBrandIcon = readFileSync(
      path.join(REPO_ROOT, 'apps/desktop/resources/brand-icon.png'),
    );
    const appIcon192 = readFileSync(path.join(REPO_ROOT, 'public/app-icons/icon-192x192.png'));
    expect(desktopBrandIcon.equals(appIcon192)).toBe(true);
  });
});
