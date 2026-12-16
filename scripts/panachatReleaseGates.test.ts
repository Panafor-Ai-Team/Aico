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

  it.each(['deploy-canary', 'deploy-preview', 'docker-smoke', 'preview'])(
    '%s frees runner disk space before every Docker image build',
    (name) => {
      const { jobs } = parse(workflow(name)) as {
        jobs: Record<string, { steps?: Array<{ name?: string; run?: string; uses?: string }> }>;
      };
      const dockerJobs = Object.entries(jobs).filter(([, job]) =>
        job.steps?.some((step) => step.uses?.startsWith('docker/build-push-action@')),
      );
      expect(dockerJobs.length).toBeGreaterThan(0);

      for (const [jobId, job] of dockerJobs) {
        const steps = job.steps ?? [];
        const buildIndex = steps.findIndex((step) =>
          step.uses?.startsWith('docker/build-push-action@'),
        );
        const freeDiskIndex = steps.findIndex(
          (step) =>
            typeof step.run === 'string' &&
            step.run.includes('/usr/share/dotnet') &&
            step.run.includes('/usr/local/lib/android'),
        );
        expect(
          freeDiskIndex,
          `${name}.yml job "${jobId}" must free disk space`,
        ).toBeGreaterThanOrEqual(0);
        expect(
          freeDiskIndex,
          `${name}.yml job "${jobId}" must free disk space before building the Docker image`,
        ).toBeLessThan(buildIndex);
      }
    },
  );
});
