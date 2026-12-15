// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

describe('control-plane CI/CD wiring', () => {
  it('builds and deploys a GHCR control-plane image on canary and preview', () => {
    const canary = read('.github/workflows/deploy-canary.yml');
    const preview = read('.github/workflows/deploy-preview.yml');

    for (const yaml of [canary, preview]) {
      expect(yaml).toContain('build-control-plane:');
      expect(yaml).toContain('file: ./apps/aico-control-plane/Dockerfile');
      expect(yaml).toContain('PANACHAT_CONTROL_PLANE_IMAGE');
      const gates = yaml.match(/^ {4}needs: \[([^\]]+)\]$/m)?.[1].split(', ');
      expect(gates).toEqual(expect.arrayContaining(['build', 'build-control-plane']));
    }
  });

  it('bounds image pulls so a stalled registry cannot outlive the SSH step', () => {
    const script = read('scripts/panachat-deploy-remote.sh');

    // Every pull goes through the bounded retry; compose must not pull again.
    expect(script).not.toMatch(/^\s*docker pull /m);
    expect(script).toContain('timeout -k 30 "$PULL_TIMEOUT" docker pull "$ref"');
    expect(script).toContain('pull_with_retry "$image"');
    expect(script).toContain('pull_with_retry "$PANACHAT_CONTROL_PLANE_IMAGE"');
    expect(script).toMatch(/up -d --no-deps --force-recreate --pull never "\$inactive_compose"/);

    for (const file of ['deploy-canary.yml', 'deploy-preview.yml']) {
      expect(read(`.github/workflows/${file}`)).toContain('command_timeout: 75m');
    }
  });

  it('deploys canary without the host contacting GitHub', () => {
    const canary = read('.github/workflows/deploy-canary.yml');
    const deployStep = canary.slice(canary.indexOf('- name: Deploy over SSH'));

    // Prod could not resolve github.com (2026-11-09): operations files and, when GHCR is
    // unreachable, images reach the host over SSH from the runner first.
    expect(canary.indexOf('./scripts/panachat-ship-release.sh')).toBeGreaterThan(-1);
    expect(canary.indexOf('./scripts/panachat-ship-release.sh')).toBeLessThan(
      canary.indexOf('- name: Deploy over SSH'),
    );
    for (const channel of ['canary', 'preview']) {
      const workflow = read(`.github/workflows/deploy-${channel}.yml`);
      const ssh = workflow.slice(workflow.indexOf('uses: appleboy/ssh-action'));
      expect(workflow).toContain('npm run check:deploy-isolation');
      expect(workflow).toContain('Ship deployment bundle and images');
      expect(workflow).toContain('DEPLOY_REVISION: ${{ github.sha }}');
      expect(ssh).toContain(`run ${channel} deploy "$DEPLOY_REVISION" "$IMAGE"`);
      expect(ssh).not.toMatch(/git (?:clone|bundle|fetch|pull|merge|archive)/);
    }
    const ship = read('scripts/panachat-ship-release.sh');
    expect(ship).toContain('sha256sum --check --status');
    expect(ship).not.toMatch(/git (?:clone|bundle|fetch|pull|merge|archive)/);
    expect(deployStep).not.toMatch(/git (fetch|pull)/);
    expect(deployStep).toContain('docker login ghcr.io');
    expect(deployStep).toMatch(/--password-stdin \|\| echo "WARN: ghcr\.io login failed/);

    // drone-ssh (script_stop) appends an exit-code check after every script line
    // not ending in a backslash, so an operator at the end of a line takes that
    // check as its right-hand side: `login ||` then exited on the login failure.
    const sshScript = deployStep.slice(
      deployStep.indexOf('script: |') + 'script: |'.length,
      deployStep.indexOf('\n        env:'),
    );
    const dangling = sshScript
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#') && /(?:\|\||&&|\|)$/.test(line));
    expect(dangling).toEqual([]);
    expect(canary).toContain("IMAGE_TRANSFER: ${{ inputs.image_transfer || 'auto' }}");

    // An image CI already shipped must not need the registry.
    const script = read('scripts/panachat-deploy-remote.sh');
    expect(script).toContain('docker image inspect "$ref"');
  });

  it.skipIf(process.platform === 'win32')(
    'passes the ship script shell tests',
    () => {
      const out = execFileSync('bash', [path.join(root, 'scripts/panachat-ship-release.test.sh')], {
        encoding: 'utf8',
        timeout: 60_000,
      });
      expect(out).toContain('OK: panachat-ship-release');
    },
    70_000,
  );

  it('prunes untagged images by the labels CI puts on them', () => {
    const script = read('scripts/panachat-deploy-remote.sh');

    // A renamed label would silently stop the prune from matching anything.
    const titles = script
      .match(/^IMAGE_TITLES=\(([^)]*)\)$/m)?.[1]
      .split(/\s+/)
      .sort();
    for (const file of ['deploy-canary.yml', 'deploy-preview.yml']) {
      const labels = [
        ...read(`.github/workflows/${file}`).matchAll(/org\.opencontainers\.image\.title=(\S+)/g),
      ].map((m) => m[1]);
      expect(labels.sort()).toEqual(titles);
    }

    // Dangling only (no -a / --all), our labels only, nothing but images.
    const code = script.replaceAll(/^\s*#.*$/gm, '');
    expect(code.match(/docker \w+ prune/g)).toEqual(['docker image prune']);
    expect(code).toContain(
      'docker image prune -f \\\n      --filter "label=org.opencontainers.image.title=$title" 2>&1)"',
    );
    // Last step of a deploy, after the control plane released its old image.
    expect(script).toMatch(/\n {2}deploy_control_plane\n {2}prune_dangling_images\n/);
  });

  it.skipIf(process.platform === 'win32')(
    'passes the deploy script shell tests',
    () => {
      const out = execFileSync(
        'bash',
        [path.join(root, 'scripts/panachat-deploy-remote.test.sh')],
        {
          encoding: 'utf8',
          timeout: 60_000,
        },
      );
      expect(out).toContain('OK: panachat-deploy-remote');
    },
    70_000,
  );

  it('recreates the control-plane container without compose down -v', () => {
    const script = read('scripts/panachat-deploy-remote.sh');
    const compose = read('docker-compose/deploy/docker-compose.panachat.yml');
    const dockerfile = read('apps/aico-control-plane/Dockerfile');

    expect(script).toContain('deploy_control_plane');
    expect(script).toMatch(
      /compose_with_profile control-plane up -d --no-deps --force-recreate --pull never panachat-control-plane/,
    );
    expect(script).not.toMatch(/^\s*(docker compose|compose).*down\s+-v/m);

    expect(compose).not.toMatch(
      /panachat-control-plane:[\s\S]*?volumes:[\t\v\f\r \xA0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]*\n\s*-\s+\.\.:\/app/,
    );
    expect(compose).toContain("'S3_INTERNAL_ENDPOINT=${S3_INTERNAL_ENDPOINT:-http://rustfs:9000}'");
    expect(compose).toContain('RUSTFS_CORS_ALLOWED_ORIGINS=${RUSTFS_CORS_ALLOWED_ORIGINS:-*}');
    expect(compose).toContain('pull_policy: always');

    expect(dockerfile).toContain('pnpm run build:spa:control-plane');
    expect(dockerfile).toContain('pnpm --filter @aico/control-plane build');
    expect(dockerfile).toContain('CMD ["node", "dist/standalone.js"]');
    expect(dockerfile).toContain('Do not bind-mount');
    expect(dockerfile).not.toMatch(/pnpm i[^\n]*--frozen-lockfile/);
    expect(dockerfile).not.toMatch(/--config\.dangerouslyAllowAllBuilds/);
  });

  it('prints moz-like status (users, health) and deploys chat even if control-plane build fails', () => {
    const script = read('scripts/panachat-deploy-remote.sh');
    const canary = read('.github/workflows/deploy-canary.yml');
    const preview = read('.github/workflows/deploy-preview.yml');

    expect(script).toContain('echo "Users:');
    expect(script).toContain('Platform admins:');
    expect(script).toContain('FROM platform_admin_users');
    expect(script).toContain('Control plane /health');

    for (const yaml of [canary, preview]) {
      expect(yaml).toContain("needs.build.result == 'success'");
      expect(yaml).toContain('cancel-in-progress: true');
      expect(yaml).toContain('cancel-in-progress: false');
    }
    expect(canary).toContain('group: deploy-canary-ssh');
    expect(preview).toContain('group: deploy-preview-ssh');
  });

  // Prod (2026-11-09): the DC resolvers refused foreign domains, so the app could
  // not resolve the model gateway (EAI_AGAIN) and every chat and task failed.
  it('pins public DNS on every container that calls out', () => {
    const compose = read('docker-compose/deploy/docker-compose.panachat.yml');

    expect(compose).toMatch(
      /^x-panachat-dns: &panachat-dns\n {2}- \$\{PANACHAT_DNS_1:-1\.1\.1\.1\}/m,
    );
    for (const service of [
      'panachat-blue',
      'panachat-green',
      'panachat-control-plane',
      'searxng',
    ]) {
      const start = compose.indexOf(`\n  ${service}:\n`);
      expect(start).toBeGreaterThan(-1);
      const next = compose.slice(start + 1).search(/\n {2}[\w-]+:\n|\n\S/);
      const block = compose.slice(start, next === -1 ? undefined : start + 1 + next);
      expect(block, service).toContain('dns: *panachat-dns');
    }
  });

  it('configures S3 CORS so browser chat-image PUT is not blocked', () => {
    const compose = read('docker-compose/deploy/docker-compose.panachat.yml');
    const nginx = read('docker-compose/deploy/nginx/panachat-s3-site.example.conf');

    expect(compose).toContain('RUSTFS_CORS_ALLOWED_ORIGINS=${RUSTFS_CORS_ALLOWED_ORIGINS:-*}');
    expect(nginx).toContain('Access-Control-Allow-Origin');
    expect(nginx).toContain('proxy_hide_header Access-Control-Allow-Origin');
    expect(nginx).toContain('return 204');
    expect(nginx).toContain('not object authorization');
  });

  it('backs up the active stack, never prod state during preview deploys', () => {
    const script = read('scripts/panachat-deploy-remote.sh');
    const backup = read('scripts/panachat-backup.sh');

    // Strict deployments pass the validated settings without reparsing the host file.
    expect(script).toContain('export PANACHAT_INFRA_ENV_FILE="$INFRA_ENV_FILE"');
    expect(script).toContain('local backup_env="${PANACHAT_INFRA_ENV_FILE:-$INFRA_ENV_FILE}"');
    expect(script).toContain(
      'PANACHAT_INFRA_ENV_FILE="$backup_env" "$ROOT/scripts/panachat-backup.sh"',
    );
    // …and the backup script must not hardcode the prod $DEPLOY_DIR/.env.
    expect(backup).toContain('local envf="${PANACHAT_INFRA_ENV_FILE:-$DEPLOY_DIR/.env}"');
    expect(backup).not.toContain('"$DEPLOY_DIR/.env" 2>/dev/null | cut -d= -f2-');
  });

  it('creates the S3 bucket with private defaults and grants no anonymous read policy', () => {
    const compose = read('docker-compose/deploy/docker-compose.panachat.yml');
    const deployCompose = read('docker-compose/deploy/docker-compose.yml');
    const bucket = JSON.parse(read('docker-compose/deploy/bucket.config.json')) as {
      Statement: unknown[];
    };

    const initCommand = compose.match(/^ {4}command: -c '.*s3api create-bucket.*'$/m)?.[0];
    expect(initCommand).toContain('s3api create-bucket --bucket lobe');
    expect(initCommand).toContain('s3api head-bucket --bucket lobe');
    expect(initCommand).not.toMatch(/--acl|--grant|put-bucket-policy/);
    expect(deployCompose).toContain('mc anonymous set none "rustfs/lobe"');
    expect(bucket.Statement).toEqual([]);
  });
});
