// @vitest-environment happy-dom
import { existsSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { type FaviconState, updateFaviconDOM } from './FaviconProvider';

const PUBLIC_DIR = path.resolve(__dirname, '../../../public');

const getIconLinks = () =>
  Array.from(
    document.head.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"]'),
  );

describe('updateFaviconDOM', () => {
  beforeEach(() => {
    document.head
      .querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]')
      .forEach((link) => link.remove());
  });

  afterEach(() => {
    document.head
      .querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]')
      .forEach((link) => link.remove());
  });

  it('preserves the SVG favicon last after ICO fallbacks for every state', () => {
    const initialSvg = document.createElement('link');
    initialSvg.rel = 'icon';
    initialSvg.type = 'image/svg+xml';
    initialSvg.href = '/favicon.svg?v=4';
    document.head.append(initialSvg);

    const states: Array<{ expectedSvg: string; state: FaviconState }> = [
      { expectedSvg: '/favicon.svg', state: 'default' },
      { expectedSvg: '/favicon-progress.svg', state: 'progress' },
      { expectedSvg: '/favicon-done.svg', state: 'done' },
      { expectedSvg: '/favicon-error.svg', state: 'error' },
    ];

    for (const { state, expectedSvg } of states) {
      updateFaviconDOM(state, false);

      const links = getIconLinks();
      expect(links).toHaveLength(3);

      const lastLink = links.at(-1)!;
      expect(lastLink.rel).toBe('icon');
      expect(lastLink.type).toBe('image/svg+xml');
      expect(new URL(lastLink.href, 'https://example.com').pathname).toBe(expectedSvg);

      // Every generated favicon path must exist under public/
      for (const link of links) {
        const pathname = new URL(link.href, 'https://example.com').pathname;
        expect(existsSync(path.join(PUBLIC_DIR, pathname.slice(1)))).toBe(true);
      }
    }
  });
});
