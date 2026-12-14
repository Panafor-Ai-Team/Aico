import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../..');

describe('Persian font rendering assets and CSS overrides', () => {
  it('defines both Vazirmatn and unicode-range-scoped Vazirmatn Persian faces', () => {
    const css = readFileSync(path.join(REPO_ROOT, 'public/fonts/vazirmatn/font-face.css'), 'utf8');

    expect(css).toContain('font-family: Vazirmatn;');
    expect(css).toContain("font-family: 'Vazirmatn Persian';");
    expect(css).toContain('unicode-range:');
    expect(css).toContain('U+0600-06FF');
  });

  it('overrides theme.css :lang(fa) font variables and neutralizes RTL letter-spacing', () => {
    const css = readFileSync(path.join(REPO_ROOT, 'src/styles/global.css'), 'utf8');

    expect(css).toContain(':is(:root, [data-theme]):lang(fa)');
    expect(css).toMatch(/:lang\(fa\)\s*\{\s*--lobe-font-family:\s*vazirmatn,/i);
    expect(css).toContain("'Vazirmatn Persian'");
    expect(css).toContain('@layer lobe-density');
    expect(css).toContain('letter-spacing: normal;');
  });

  it('loads Vazirmatn in StreamingMarkdown with word-level granularity to preserve cursive joining', () => {
    const src = readFileSync(
      path.join(REPO_ROOT, 'src/components/StreamingMarkdown/index.tsx'),
      'utf8',
    );

    expect(src).toContain("streamAnimationGranularity={'word'}");
  });
});
