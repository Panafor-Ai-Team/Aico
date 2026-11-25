// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const workflowPath = path.resolve(__dirname, '../../.github/workflows/preview.yml');
const workflow = parse(readFileSync(workflowPath, 'utf8')) as {
  jobs: { preview: { steps: Array<{ name: string; run?: string }> } };
};
const step = workflow.jobs.preview.steps.find(
  ({ name }) => name === 'Start Cloudflare quick tunnels',
);

const runTunnelStep = (scenario: string) => {
  if (!step?.run) throw new Error('Missing Cloudflare quick tunnel step');

  const dir = mkdtempSync(path.join(os.tmpdir(), 'preview-tunnels-'));
  const githubEnv = path.join(dir, 'github-env');
  try {
    writeFileSync(
      path.join(dir, 'curl'),
      '#!/bin/bash\ncp "$FIXTURE_DIR/fake-cloudflared" "${!#}"\n',
      {
        mode: 0o755,
      },
    );
    // Keep polling long enough for the fake processes to write their output.
    writeFileSync(path.join(dir, 'sleep'), '#!/bin/bash\nexec /bin/sleep 0.025\n', { mode: 0o755 });
    writeFileSync(
      path.join(dir, 'fake-cloudflared'),
      `#!/bin/bash
port=\${!#}
port=\${port##*:}
echo "$port" >> "$FIXTURE_DIR/calls"
if [[ "$port" = 9000 ]]; then
  if [[ "$FIXTURE_SCENARIO" = permanent ]]; then
    echo 'quick tunnel provisioning failed with status 403'
    exit 1
  fi
  if [[ "$FIXTURE_SCENARIO" = throttled ]] || [[ "$FIXTURE_SCENARIO" = transient && ! -e "$FIXTURE_DIR/rate-limited" ]]; then
    touch "$FIXTURE_DIR/rate-limited"
    echo 'quick tunnel provisioning failed with status 429: [10000] Tunnelstore request failed'
    exit 1
  fi
fi
echo "https://fixture-$port.trycloudflare.com"
exec /bin/sleep 5
`,
    );
    const result = spawnSync('bash', ['-c', step.run], {
      encoding: 'utf8',
      env: {
        ...process.env,
        FIXTURE_DIR: dir,
        FIXTURE_SCENARIO: scenario,
        GITHUB_ENV: githubEnv,
        PATH: [dir, process.env.PATH].join(path.delimiter),
        RUNNER_TEMP: dir,
      },
      timeout: 6000,
    });
    if (result.error) throw result.error;

    return {
      calls: readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n'),
      exitCode: result.status,
      variables: existsSync(githubEnv) ? readFileSync(githubEnv, 'utf8').trim().split('\n') : [],
    };
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

describe.skipIf(process.platform === 'win32')('PR preview Cloudflare tunnels', () => {
  it('retries only the rate-limited tunnel and exports both working URLs', () => {
    expect(runTunnelStep('transient')).toEqual({
      calls: ['3210', '9000', '9000'],
      exitCode: 0,
      variables: [
        'APP_URL=https://fixture-3210.trycloudflare.com',
        'S3_URL=https://fixture-9000.trycloudflare.com',
      ],
    });
  });

  it('fails after exhausting retries without exporting a partial preview', () => {
    expect(runTunnelStep('throttled')).toEqual({
      calls: ['3210', '9000', '9000', '9000', '9000'],
      exitCode: 1,
      variables: [],
    });
  });

  it('surfaces a permanent failure without retrying it', () => {
    expect(runTunnelStep('permanent')).toEqual({
      calls: ['3210', '9000'],
      exitCode: 1,
      variables: [],
    });
  });
});
