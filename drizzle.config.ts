import * as dotenv from 'dotenv';
import type { Config } from 'drizzle-kit';

import { schemaFiles } from './scripts/migrateServerDB/schemaFiles';

dotenv.config();

export default {
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
  dialect: 'postgresql',
  out: './packages/database/migrations',

  schema: schemaFiles(process.cwd()).main,
  strict: true,
} satisfies Config;
