import { sql } from 'drizzle-orm';
import { boolean, index, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

import { idGenerator } from '../../utils/idGenerator';
import { createdAt, timestamptz, updatedAt } from '../_helpers';
import { organizationMembers, organizations } from './organizations';

export const organizationTeams = pgTable(
  'organization_teams',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('organizationTeams'))
      .notNull()
      .primaryKey(),
    orgId: text('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    archivedAt: timestamptz('archived_at'),
    archivedByMemberId: text('archived_by_member_id'),
    archivedIntoTeamId: text('archived_into_team_id'),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('organization_teams_org_slug_uidx').on(t.orgId, t.slug),
    index('organization_teams_org_id_idx').on(t.orgId),
    uniqueIndex('organization_teams_unique_default_idx')
      .on(t.orgId)
      .where(sql`${t.isDefault} = true`),
  ],
);

export type OrganizationTeamItem = typeof organizationTeams.$inferSelect;
export type NewOrganizationTeam = typeof organizationTeams.$inferInsert;

export const organizationTeamMembers = pgTable(
  'organization_team_members',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('organizationTeamMembers'))
      .notNull()
      .primaryKey(),
    teamId: text('team_id')
      .references(() => organizationTeams.id, { onDelete: 'cascade' })
      .notNull(),
    orgMemberId: text('org_member_id')
      .references(() => organizationMembers.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('organization_team_members_team_member_uidx').on(t.teamId, t.orgMemberId),
    uniqueIndex('organization_team_members_member_uidx').on(t.orgMemberId),
    index('organization_team_members_team_id_idx').on(t.teamId),
  ],
);

export type OrganizationTeamMemberItem = typeof organizationTeamMembers.$inferSelect;
export type NewOrganizationTeamMember = typeof organizationTeamMembers.$inferInsert;

export const modelAccessRules = pgTable(
  'model_access_rules',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('modelAccessRules'))
      .notNull()
      .primaryKey(),
    orgId: text('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    scope: text('scope').notNull(),
    orgMemberId: text('org_member_id').references(() => organizationMembers.id, {
      onDelete: 'cascade',
    }),
    teamId: text('team_id').references(() => organizationTeams.id, { onDelete: 'cascade' }),
    modelId: text('model_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('model_access_rules_org_id_idx').on(t.orgId),
    index('model_access_rules_org_member_id_idx').on(t.orgMemberId),
    index('model_access_rules_team_id_idx').on(t.teamId),
  ],
);

export type ModelAccessRuleItem = typeof modelAccessRules.$inferSelect;
export type NewModelAccessRule = typeof modelAccessRules.$inferInsert;
