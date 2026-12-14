// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createPGlite } from '../../packages/database/src/core/pgliteSnapshot';

describe('PR preview skill catalog', () => {
  it('seeds only installable skills and preserves arbitrary Markdown as data', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'skills-preview-'));
    const client = createPGlite();
    try {
      const fixture = path.join(dir, 'fixture.mjs');
      const archives = path.join(dir, 'archives');
      const content = "# Reader's guide\n\\.\nA second line";
      writeFileSync(
        fixture,
        `
        globalThis.fetch = async (url) => {
          const [, id, zip] = new URL(url).pathname.match(/^\\/api\\/v1\\/skills\\/([^/]+)(\\/download)?$/);
          if (zip) return id === 'anthropics-skills-frontend-design'
            ? new Response(new Uint8Array([80, 75, 3, 4, 1]))
            : new Response('unavailable', { status: 404 });
          return Response.json({identifier:id, name:'Design', category:'web-frontend-development',
            content:${JSON.stringify(content)}, installCount:42, github:{stars:7}});
        };
      `,
      );
      const result = spawnSync(
        process.execPath,
        ['--import', fixture, path.resolve(__dirname, '../preview/skill-catalog.mjs'), archives],
        { encoding: 'utf8' },
      );
      expect(result.status, result.stderr).toBe(0);
      await client.exec(result.stdout);
      expect(readdirSync(archives)).toEqual(['anthropics-skills-frontend-design.zip']);
      const rows = await client.query(
        'SELECT identifier, category, content, installs, stars FROM skill_catalog',
      );
      expect(rows.rows).toEqual([
        {
          category: 'web-frontend-development',
          content,
          identifier: 'anthropics-skills-frontend-design',
          installs: 42,
          stars: 7,
        },
      ]);
    } finally {
      await client.close();
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
