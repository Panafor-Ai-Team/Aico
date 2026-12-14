import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const workflow = (name: string) =>
  readFileSync(path.resolve(import.meta.dirname, '../.github/workflows', name + '.yml'), 'utf8');

describe('release gates', () => {
  it.each(['aico-tests', 'docker-smoke', 'type-check', 'migration-ledger', 'preview'])(
    '%s never publishes the repository',
    (name) => {
      const source = workflow(name);
      expect(source).not.toMatch(/repo-public|REPO_ADMIN_PAT|set-repo-visibility/);
      expect(parse(source).jobs).toBeDefined();
    },
  );

  it('checks the image for the deployed better-auth floor as well as the MCP SDK', () => {
    const smoke = workflow('docker-smoke');
    // Next may inline auth, leaving no standalone copy for the image scan.
    const docker = readFileSync(path.resolve(import.meta.dirname, '../Dockerfile'), 'utf8');
    const builder = docker.split('RUN npm run build:docker')[0];
    expect(builder).toContain("require('./node_modules/better-auth/package.json').version");
    expect(builder).toContain("require('./package.json').dependencies['better-auth']");
    expect(builder).toContain('actual !== pinned');
    expect(builder).toContain("satisfies(actual, '>=1.7.16')");
    expect(smoke).toContain('better-auth@');
    expect(smoke).toContain('[1, 7, 16]');
    expect(smoke).toContain('@modelcontextprotocol+sdk@');
  });

  it('requires both images for deployment', () => {
    const { deploy } = parse(workflow('deploy-canary')).jobs;
    for (const job of ['build', 'build-control-plane']) {
      expect(deploy.needs).toContain(job);
      expect(deploy.if).toContain(`needs.${job}.result == 'success'`);
    }
  });
});
