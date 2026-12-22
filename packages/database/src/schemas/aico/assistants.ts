import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, timestamptz, updatedAt } from '../_helpers';
import { users } from '../user';
import { organizations } from './organizations';

// Provenance is a membership snapshot. Neither departure nor account deletion
// transfers the editor role to another incarnation of the same membership.
export const orgAssistants = pgTable(
  'org_assistants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id),
    creatorId: text('creator_id').notNull(),
    creatorGeneration: integer('creator_generation').notNull(),
    editorId: text('editor_id').notNull(),
    editorGeneration: integer('editor_generation').notNull(),
    version: integer('version').default(1).notNull(),
    status: text('status').default('active').notNull(),
    name: text('name').notNull(),
    instructions: text('instructions').notNull(),
    model: text('model').notNull(),
    category: text('category').notNull(),
    template: text('template'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('org_assistant_scope').on(t.orgId, t.id),
    check('org_assistant_status', sql`${t.status} IN ('active','disabled') AND ${t.version}>0`),
  ],
);

const reference = () => ({
  orgId: text('org_id').notNull(),
  assistantId: uuid('assistant_id').notNull(),
});

// Existing team and member IDs are checked in the locking transaction, as
// pre-archive binaries still hard-delete teams. Keep the historical targets.
export const orgAssistantAssignments = pgTable(
  'org_assistant_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ...reference(),
    scope: text('scope').notNull(),
    teamId: text('team_id'),
    memberId: text('member_id'),
    generation: integer('generation'),
    grantedBy: text('granted_by').notNull(),
    createdAt: createdAt(),
    revokedAt: timestamptz('revoked_at'),
  },
  (t) => [
    foreignKey({
      columns: [t.orgId, t.assistantId],
      foreignColumns: [orgAssistants.orgId, orgAssistants.id],
      name: 'org_assignment_assistant_fk',
    }),
    check(
      'org_assignment_target',
      sql`(
 (${t.scope}='organization' AND ${t.teamId} IS NULL AND ${t.memberId} IS NULL AND ${t.generation} IS NULL)
 OR (${t.scope}='team' AND ${t.teamId} IS NOT NULL AND ${t.memberId} IS NULL AND ${t.generation} IS NULL)
 OR (${t.scope}='member' AND ${t.teamId} IS NULL AND ${t.memberId} IS NOT NULL AND ${t.generation} IS NOT NULL AND ${t.generation}>0)
 )`,
    ),
    uniqueIndex('org_assignment_org_live')
      .on(t.orgId, t.assistantId)
      .where(sql`${t.scope}='organization' AND ${t.revokedAt} IS NULL`),
    uniqueIndex('org_assignment_team_live')
      .on(t.orgId, t.assistantId, t.teamId)
      .where(sql`${t.scope}='team' AND ${t.revokedAt} IS NULL`),
    uniqueIndex('org_assignment_member_live')
      .on(t.orgId, t.assistantId, t.memberId, t.generation)
      .where(sql`${t.scope}='member' AND ${t.revokedAt} IS NULL`),
  ],
);

// Text-only, organization-owned reference material. No personal KBs, files,
// URLs for automatic retrieval or delegated credentials are accepted.
export const orgAssistantSources = pgTable(
  'org_assistant_sources',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ...reference(),
    authorId: text('author_id').notNull(),
    version: integer('version').notNull(),
    content: text('content'),
    createdAt: createdAt(),
    revokedAt: timestamptz('revoked_at'),
  },
  (t) => [
    foreignKey({
      columns: [t.orgId, t.assistantId],
      foreignColumns: [orgAssistants.orgId, orgAssistants.id],
      name: 'org_source_assistant_fk',
    }),
    uniqueIndex('org_source_live')
      .on(t.orgId, t.assistantId)
      .where(sql`${t.revokedAt} IS NULL`),
    check('org_source_erasure', sql`(${t.revokedAt} IS NULL)=(${t.content} IS NOT NULL)`),
  ],
);

// Dedicated chat references are deliberately absent from native agent, topic,
// file and message tables. Only the caller's plain text survives revocation.
export const orgAssistantTurns = pgTable(
  'org_assistant_turns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ...reference(),
    requestId: uuid('request_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    memberId: text('member_id').notNull(),
    generation: integer('generation').notNull(),
    version: integer('version').notNull(),
    name: text('name').notNull(),
    prompt: text('prompt').notNull(),
    reply: text('reply'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.orgId, t.assistantId],
      foreignColumns: [orgAssistants.orgId, orgAssistants.id],
      name: 'org_turn_assistant_fk',
    }),
    uniqueIndex('org_turn_request').on(t.userId, t.requestId),
    index('org_turn_history').on(t.userId, t.createdAt),
    index('org_turn_context').on(t.orgId, t.assistantId, t.memberId, t.generation, t.createdAt),
  ],
);
