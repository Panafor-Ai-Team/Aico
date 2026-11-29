import path from 'node:path';

import solid from '@solidjs/vite-plugin';
import tailwind from '@tailwindcss/vite';
import { defineConfig } from 'vite';

import { lazyLanguageCatalogs } from '../packages/i18n/src/vite-plugin.ts';

export default defineConfig({
  base: './',
  build: {
    emptyOutDir: true,
    outDir: process.env.PANABOT_EMBEDDED_OUTPUT,
    target: 'chrome130',
  },
  plugins: [
    solid({ performanceTracks: false }),
    tailwind({ optimize: false }),
    lazyLanguageCatalogs(),
  ],
  resolve: { dedupe: ['solid-js', '@solidjs/web'] },
  root: path.resolve(import.meta.dirname),
});
