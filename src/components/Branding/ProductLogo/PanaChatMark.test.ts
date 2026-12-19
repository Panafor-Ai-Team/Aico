import { readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import {
  getPanaChatMarkPalette,
  PANACHAT_BRAND_COLORS,
  resolvePanaChatMarkVariant,
} from './PanaChatMark';

const REPO_ROOT = path.resolve(__dirname, '../../../..');

const decodeRgbaPng = (buffer: Buffer) => {
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const colorType = buffer.readUInt8(25);
  expect(colorType).toBe(6); // RGBA

  const idatChunks: Buffer[] = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') idatChunks.push(buffer.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }

  const raw = inflateSync(Buffer.concat(idatChunks));
  const stride = width * 4;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowStart + x];
      const left = x >= 4 ? pixels[outStart + x - 4] : 0;
      const up = y > 0 ? pixels[outStart - stride + x] : 0;
      const upLeft = x >= 4 && y > 0 ? pixels[outStart - stride + x - 4] : 0;
      let recon = val;
      if (filter === 1) recon = (val + left) & 0xff;
      else if (filter === 2) recon = (val + up) & 0xff;
      else if (filter === 3) recon = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const pr = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        recon = (val + pr) & 0xff;
      }
      pixels[outStart + x] = recon;
    }
  }
  return { height, pixels, width };
};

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

  it('ships tight-framed, background-free SVG and raster website favicons', () => {
    for (const file of [
      'public/favicon.svg',
      'public/favicon-progress.svg',
      'public/favicon-done.svg',
      'public/favicon-error.svg',
      'apps/desktop/resources/brand-mark.svg',
    ]) {
      const svg = readFileSync(path.join(REPO_ROOT, file), 'utf8');
      expect(svg).toContain('viewBox="10 6 236 236"');
      expect(svg).not.toContain('<rect');
    }

    for (const file of [
      'public/favicon-16x16.png',
      'public/favicon-32x32.png',
      'apps/desktop/resources/tray.png',
      'apps/desktop/resources/trayTemplate.png',
      'apps/desktop/resources/trayTemplate@2x.png',
    ]) {
      const { width, height, pixels } = decodeRgbaPng(readFileSync(path.join(REPO_ROOT, file)));
      const alphaAt = (x: number, y: number) => pixels[(y * width + x) * 4 + 3];

      // All four corners must be fully transparent (no background tile)
      expect([
        alphaAt(0, 0),
        alphaAt(width - 1, 0),
        alphaAt(0, height - 1),
        alphaAt(width - 1, height - 1),
      ]).toEqual([0, 0, 0, 0]);

      // Visible mark must fill almost the entire canvas width for small-tab legibility
      let minX = width;
      let maxX = -1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (alphaAt(x, y) > 0) {
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
          }
        }
      }
      expect((maxX - minX + 1) / width).toBeGreaterThanOrEqual(0.9);
    }
  });

  it.each([
    'index.html',
    'index.mobile.html',
    'index.auth.html',
    'index.workbench.html',
    'apps/desktop/index.html',
    'apps/desktop/popup.html',
    'apps/desktop/overlay.html',
    'apps/share/index.html',
    'apps/workbench/index.html',
    'apps/auth/app/root.tsx',
    'apps/share/app/root.tsx',
  ])('%s lists the SVG favicon after the ICO fallback so browsers prefer SVG', (file) => {
    const content = readFileSync(path.join(REPO_ROOT, file), 'utf8');
    const icoIndex = content.indexOf('/favicon.ico');
    const svgIndex = content.indexOf('/favicon.svg');

    expect(icoIndex).toBeGreaterThan(-1);
    expect(svgIndex).toBeGreaterThan(icoIndex);
  });
});
