import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import { migrateTeamModelDefaults } from '../../packages/database/src/utils/teamModelDefaults';

// Run with bunx tsx scripts/aico/migrateTeamModelDefaults.ts to preview.
// Pass --apply to persist the matching defaults in bounded transactions.
const main = async () => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');
  const apply = process.argv.includes('--apply');
  const pool = new pg.Pool({ connectionString, max: 1 });
  try {
    const result = await migrateTeamModelDefaults(drizzle(pool), { apply });
    console.log({ ...result, mode: apply ? 'apply' : 'preview' });
  } finally {
    await pool.end();
  }
};

void main();
