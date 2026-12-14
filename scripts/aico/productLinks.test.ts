// @vitest-environment node
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const destinations =
  /(?:https?:)?\/\/(?:[\w.-]*\.)?(?:lobehub\.(?:com|cn)|lobechat\.com|lobe\.chat|github\.com\/lobehub)(?:[/?#"'\s]|$)|mailto:[^@\s]+@lobehub\.com/i;

describe('product links', () => {
  it('ships no upstream destinations in UI, localizations, public prompts, or share and sign-in shells', () => {
    const paths = globSync(
      [
        'src/{components,features,routes,layout,spa}/**/*.{ts,tsx}',
        'src/app/spa/**/*.ts',
        'src/libs/{next,metadata}/**/*.ts',
        'apps/{auth,workbench,share}/{app,workers}/**/*.{ts,tsx}',
        'apps/{auth,workbench,share}/wrangler.jsonc',
        'packages/{builtin-tool-skill-store,builtin-skills,prompts,locales}/src/**/*.ts',
        'locales/**/*.json',
        'public/acceptance/*.md',
        'packages/openapi/openapi.yml',
      ],
      { cwd: root },
    );
    expect(paths).toContain('src/features/Marketplace/Agents/AgentDetail.tsx');
    const hits: string[] = [];
    for (const file of paths) {
      if (/\.(?:test|spec)\.|\/(?:__tests__|__fixtures__|__mocks__)\//.test(file)) continue;
      const body = readFileSync(path.resolve(root, file), 'utf8');
      if (!destinations.test(body)) continue;
      for (const [index, line] of body.split('\n').entries()) {
        if (!/^\s*(?:\/\/|\*|\/\*)/.test(line) && destinations.test(line))
          hits.push(file + '#L' + (index + 1));
      }
    }
    expect(hits).toEqual([]);
  });
});
