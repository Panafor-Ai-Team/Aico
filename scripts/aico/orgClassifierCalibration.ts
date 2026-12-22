import { readFile } from 'node:fs/promises';

import { calibrateClassifier } from '../../apps/server/src/services/aico/org/usageClassifierCalibration';

// Offline only. With no arguments export synthetic validation prompts.
// Pass a JSON file with version, provider, model, origin, region, threshold and
// validation [{id,prediction}]. Add approval {approvalId, minimumPrecision,
// minimumRecall, maximumAbstention} to unlock heldout prompts. Add heldout
// [{id,prediction}] for the final comparison against the approved limits.
async function main() {
  const [, , file, ...extra] = process.argv;
  if (extra.length) throw new Error('INVALID_ARGUMENTS');
  const input: unknown = file ? JSON.parse(await readFile(file, 'utf8')) : undefined;
  const result = calibrateClassifier(input);
  console.log(JSON.stringify(result, null, 2));
  if ('passed' in result && !result.passed) process.exitCode = 1;
}

main().catch(() => {
  // Suppress parser diagnostics that may echo untrusted provider text.
  console.error('Calibration failed. Check sample IDs, deployment and approved thresholds.');
  process.exitCode = 2;
});
