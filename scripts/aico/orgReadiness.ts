import pg from 'pg';

import { readOrganizationReadiness } from '../../apps/server/src/services/aico/org/readiness';

// Supply a read-only connection to a restored database in DATABASE_URL.
// This inventory is evidence for review, never an automatic release decision.
const main = async () => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || process.argv.length !== 2) {
    console.error('Set DATABASE_URL for an isolated restore. This command accepts no arguments.');
    process.exitCode = 2;
    return;
  }
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const inventory = await readOrganizationReadiness((statement) => client.query(statement));
    console.log(JSON.stringify(inventory, null, 2));
  } finally {
    await client.end();
  }
};

main().catch(() => {
  console.error(
    'Organization inventory failed. Check the restored schema, connection and read permissions.',
  );
  process.exitCode = 1;
});
