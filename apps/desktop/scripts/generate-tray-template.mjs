#!/usr/bin/env node
/**
 * Generate the background-free desktop tray icon set from the vector PanaChat mark.
 *
 * Template images must contain only black pixels and an alpha channel;
 * macOS then recolors them automatically based on the menu bar theme.
 *
 * Renders three files in apps/desktop/resources:
 *   - tray.png               (32x32 warm amber transparent icon for Windows/Linux)
 *   - trayTemplate.png       (@1x, 18x18 monochrome template for macOS)
 *   - trayTemplate@2x.png    (@2x, 36x36 monochrome template for macOS Retina)
 *
 * Run: bun run apps/desktop/scripts/generate-tray-template.mjs
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'resources');

const OUTER_ARCH_D = 'M26 214 V136 A102 102 0 0 1 230 136 V214';
const INNER_ARCH_D =
  'M58 224 V136 A70 70 0 0 1 174.10 83.3 Q173.8 94.5 162 99.34 A50 50 0 0 0 78 136 V190 Z';
const WAVE_D = 'M82 213 L103 178 Q113 160 125 176 L139 195 Q151 209 163 194 L169 185';
const SPARKLE_LG_D =
  'M177 129 C180.230 142.870 182.130 144.770 196 148 C182.130 151.230 180.230 153.130 177 167 C173.770 153.130 171.870 151.230 158 148 C171.870 144.770 173.770 142.870 177 129 Z';
const SPARKLE_SM_D =
  'M196 171 C197.360 176.840 198.160 177.640 204 179 C198.160 180.360 197.360 181.160 196 187 C194.640 181.160 193.840 180.360 188 179 C193.840 177.640 194.640 176.840 196 171 Z';

const buildTraySvg = (color) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 6 236 236" width="512" height="512">` +
      `<path d="${OUTER_ARCH_D}" fill="none" stroke="${color}" stroke-width="24" stroke-linecap="round"/>` +
      `<path d="${INNER_ARCH_D}" fill="${color}"/>` +
      `<g fill="${color}">` +
      `<path d="${WAVE_D}" fill="none" stroke="${color}" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="${SPARKLE_LG_D}"/>` +
      `<path d="${SPARKLE_SM_D}"/>` +
      `</g></svg>`,
  );

async function render(size, outFile, template) {
  const source = buildTraySvg(template ? '#000000' : '#DC9A24');
  const { data, info } = await sharp(source, { density: 300 })
    .resize(size, size, { kernel: sharp.kernel.lanczos3 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (template) {
    for (let offset = 0; offset < data.length; offset += info.channels) {
      data.fill(0, offset, offset + 3);
    }
  }

  await sharp(data, { raw: info }).png().toFile(outFile);
  console.log(`wrote ${path.relative(process.cwd(), outFile)} (${size}x${size})`);
}

async function main() {
  await mkdir(outDir, { recursive: true });
  await render(32, path.join(outDir, 'tray.png'), false);
  await render(18, path.join(outDir, 'trayTemplate.png'), true);
  await render(36, path.join(outDir, 'trayTemplate@2x.png'), true);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
