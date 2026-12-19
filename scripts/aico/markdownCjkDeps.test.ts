import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Guards against the `mdast-util-to-markdown` / `mdast-util-to-markdown-cjk-friendly`
 * mismatch that crashes `@lobehub/ui`'s `<Markdown>` renderer on every message with:
 * `Error: Expected a handler with the attention API`.
 *
 * `pnpm-workspace.yaml` pins `mdast-util-to-markdown` to `2.1.2` globally while giving
 * `mdast-util-to-markdown-cjk-friendly` its own `^2.2.0` copy. When `1.0.3` moved
 * `mdast-util-to-markdown` from `dependencies` to `peerDependencies`, the scoped
 * override stopped matching and `remark-cjk-friendly` received `2.1.2` instead.
 */
const repoRoot = path.join(__dirname, '../..');

interface UnifiedProcessor {
  parse: (value: string) => {
    children: Array<{ children?: Array<{ type: string }>; type: string }>;
    type: string;
  };
  use: (plugin: unknown) => UnifiedProcessor;
}

describe('@lobehub/ui markdown remark-cjk-friendly dependency compatibility', () => {
  it('freezes and parses markdown with @lobehub/ui remark-cjk-friendly without throwing', async () => {
    const uiPackageJson = realpathSync(
      path.join(repoRoot, 'node_modules/@lobehub/ui/package.json'),
    );
    const uiRequire = createRequire(uiPackageJson);

    const [{ unified }, { default: remarkParse }, { default: remarkCjkFriendly }] =
      (await Promise.all([
        import(pathToFileURL(uiRequire.resolve('unified')).href),
        import(pathToFileURL(uiRequire.resolve('remark-parse')).href),
        import(pathToFileURL(uiRequire.resolve('remark-cjk-friendly')).href),
      ])) as [{ unified: () => UnifiedProcessor }, { default: unknown }, { default: unknown }];

    const tree = unified().use(remarkParse).use(remarkCjkFriendly).parse('**hello**');

    expect(tree.type).toBe('root');
    expect(tree.children[0]?.children?.[0]?.type).toBe('strong');
  });
});
