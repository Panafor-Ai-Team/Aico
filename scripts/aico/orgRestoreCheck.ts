import pg from 'pg';

import { compareCopies } from './orgRestoreComparison';

async function check() {
  const source = process.env.ORG_RESTORE_REFERENCE_URL;
  const target = process.env.ORG_RESTORE_CANDIDATE_URL;
  const mode = process.argv[2];
  if (
    !source ||
    !target ||
    source === target ||
    process.argv.length !== 3 ||
    !['upgrade', 'replay'].includes(mode)
  ) {
    console.error('Provide distinct isolated restore connections and choose upgrade or replay.');
    process.exitCode = 2;
    return;
  }
  const clients = [source, target].map(
    (connectionString) => new pg.Client({ connectionString, connectionTimeoutMillis: 5000 }),
  );
  try {
    await Promise.all(clients.map((c) => c.connect()));
    const report = await compareCopies(clients[0], clients[1], mode === 'upgrade');
    console.log(JSON.stringify(report));
    if (report.differences.length) process.exitCode = 1;
  } finally {
    await Promise.all(clients.map((c) => c.end()));
  }
}
check().catch(() => {
  console.error(
    'Restore comparison failed. Verify isolated copies, migration boundary and read permissions.',
  );
  process.exitCode = 1;
});
