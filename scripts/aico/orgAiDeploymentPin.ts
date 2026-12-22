import { readFile } from 'node:fs/promises';

import {
  deploymentPin,
  readManifest,
} from '../../apps/server/src/services/aico/org/orgAiDeployment';

// Run offline against the independently reviewed, non-secret policy file.
// Only the release approver should provision the result. Never derive the
// trusted pin automatically during deployment or application startup.
async function main() {
  const [, , feature, file, ...extra] = process.argv;
  if ((feature !== 'classifier' && feature !== 'manager') || !file || extra.length)
    throw new Error('INVALID_ARGUMENTS');
  console.log(deploymentPin(feature, readManifest(await readFile(file, 'utf8'))));
}

main().catch(() => {
  console.error('Expected classifier or manager and one valid, non-secret policy file.');
  process.exitCode = 2;
});
