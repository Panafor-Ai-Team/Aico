#!/usr/bin/env node
/**
 * Generate the macOS tray template icon set (black + alpha).
 *
 * Template images must contain only black pixels and an alpha channel;
 * macOS then recolors them automatically based on the menu bar theme.
 *
 * Renders two files in apps/desktop/resources:
 *   - tray.png               (32x32 color icon)
 *   - trayTemplate.png       (@1x, 18x18)
 *   - trayTemplate@2x.png    (@2x, 36x36)
 *
 * Run: bun run apps/desktop/scripts/generate-tray-template.mjs
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'resources');

const logoPath = path.resolve(__dirname, '../../../public/app-icons/icon-512x512.png');

async function render(size, outFile, template) {
  const { data, info } = await sharp(logoPath).resize(size, size).raw().toBuffer({
    resolveWithObject: true,
  });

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
