// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const workflow = parse(
  readFileSync(path.resolve(__dirname, '../../.github/workflows/preview.yml'), 'utf8'),
);
const preview = workflow.jobs.preview;
const steps = preview.steps as { env?: Record<string, string>; name: string; run?: string }[];
const password = '${{ secrets.PREVIEW_ACCOUNT_PASSWORD }}';

describe('PR preview credentials', () => {
  it('reads the Preview environment password only for the guard and account creation', () => {
    expect(preview.environment).toMatchObject({ deployment: false, name: 'Preview' });
    expect(JSON.stringify([workflow.env, preview.env])).not.toContain('PREVIEW_ACCOUNT_PASSWORD');
    const consumers = steps.filter((step) =>
      JSON.stringify(step).includes('PREVIEW_ACCOUNT_PASSWORD'),
    );
    expect(consumers.map(({ env, name }) => [name, env?.PREVIEW_PASSWORD])).toEqual([
      ['Require private preview credentials', password],
      ['Seed the preview account and its wallet', password],
    ]);
    const comment = steps.find((step) => step.name === 'Comment the preview URL');
    expect(comment).toBeDefined();
    expect(JSON.stringify(comment)).not.toMatch(/PREVIEW_(ACCOUNT_)?PASSWORD/);
  });

  it('fails early with a setup hint when missing and stays silent when configured', () => {
    const check = steps[0].run;
    if (!check) throw new Error('Missing preview credential check');
    const run = (value: string) =>
      spawnSync('bash', ['-c', check], {
        encoding: 'utf8',
        env: { PREVIEW_PASSWORD: value },
      });

    const missing = run('');
    expect(missing.status).toBe(1);
    expect(missing.stdout + missing.stderr).toContain('PREVIEW_ACCOUNT_PASSWORD');
    const configured = run(randomUUID());
    expect(configured.status).toBe(0);
    expect(configured.stdout + configured.stderr).toBe('');
  });
});
