import { sql } from 'drizzle-orm';
import { bigint, check, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

import { organizations } from './organizations';

// One bounded row per organization and actor, independent of deletable history.
// Empty actorId is reserved for the shared organization ceiling. No prompt or
// provider credential belongs in these platform-funded counters.
export const orgManagerLimits = pgTable(
  'org_manager_limits',
  {
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    actorId: text('actor_id').notNull(),
    minute: bigint('minute', { mode: 'number' }).notNull(),
    calls: integer('calls').notNull(),
    day: integer('day').notNull(),
    tokens: bigint('tokens', { mode: 'number' }).notNull(),
    cost: bigint('cost_micro_usd', { mode: 'number' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.actorId] }),
    check(
      'org_manager_limits_nonnegative',
      sql`${table.calls} >= 0 AND ${table.tokens} >= 0 AND ${table.cost} >= 0`,
    ),
  ],
);
