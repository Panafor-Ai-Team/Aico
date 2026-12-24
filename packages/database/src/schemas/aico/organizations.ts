import { sql } from 'drizzle-orm';
import { bigint, index, integer, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

import { createNanoId, generatePublicCode, idGenerator } from '../../utils/idGenerator';
import { createdAt, timestamptz, updatedAt } from '../_helpers';
import { users } from '../user';

/**
 * Aico organizations — wallets use integer minor units:
 * - Toman: bigint Toman
 * - USD: bigint micro-USD (1 USD = 1_000_000)
 */

export const organizations = pgTable(
  'organizations',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('organizations'))
      .notNull()
      .primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    publicCode: text('public_code')
      .$defaultFn(() => generatePublicCode('ORG'))
      .notNull(),
    reportingTimeZone: text('reporting_time_zone').default('Asia/Tehran'),
    reportingTimeZoneVersion: integer('reporting_time_zone_version').default(1),
    privacyNoticeVersion: text('privacy_notice_version'),
    alertSettings: jsonb('alert_settings').$type<Record<string, boolean>>(),
    ownerUserId: text('owner_user_id')
      .references(() => users.id, { onDelete: 'restrict' })
      .notNull(),
    walletBalanceToman: bigint('wallet_balance_toman', { mode: 'number' }).notNull().default(0),
    /** Allocatable balance in micro-USD. */
    walletBalanceMicroUsd: bigint('wallet_balance_micro_usd', { mode: 'number' })
      .notNull()
      .default(0),
    /** active | suspended | deleted */
    status: text('status').notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('organizations_slug_idx').on(t.slug),
    uniqueIndex('organizations_public_code_uidx').on(t.publicCode),
    index('organizations_owner_user_id_idx').on(t.ownerUserId),
    index('organizations_status_idx').on(t.status),
  ],
);

export type OrganizationItem = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;

export const organizationMembers = pgTable(
  'organization_members',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('organizationMembers'))
      .notNull()
      .primaryKey(),
    orgId: text('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: text('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    /** owner | admin | member */
    role: text('role').notNull().default('member'),
    /**
     * invited | active | disabled | revocation_pending | left
     * At most one `active` membership per user platform-wide.
     */
    status: text('status').notNull().default('invited'),
    invitedByUserId: text('invited_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    membershipGeneration: integer('membership_generation').default(1).notNull(),
    joinedAt: timestamptz('joined_at'),
    leftAt: timestamptz('left_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('organization_members_org_user_uidx').on(t.orgId, t.userId),
    index('organization_members_user_id_idx').on(t.userId),
    index('organization_members_org_id_idx').on(t.orgId),
    uniqueIndex('organization_members_unique_active_owner_idx')
      .on(t.orgId)
      .where(sql`${t.role} = 'owner' AND ${t.status} = 'active'`),
    /** Platform-wide: a user may have at most one active organization membership. */
    uniqueIndex('organization_members_unique_active_user_idx')
      .on(t.userId)
      .where(sql`${t.status} = 'active'`),
  ],
);

export type OrganizationMemberItem = typeof organizationMembers.$inferSelect;
export type NewOrganizationMember = typeof organizationMembers.$inferInsert;

export const organizationInvites = pgTable(
  'organization_invites',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('organizationInvites'))
      .notNull()
      .primaryKey(),
    orgId: text('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    assistantIds: text('assistant_ids').array(),
    inviterGeneration: integer('inviter_generation'),
    acceptedAt: timestamptz('accepted_at'),
    acceptedFunding: text('accepted_funding', { enum: ['funded', 'unfunded'] }),
    acceptedMembershipGeneration: integer('accepted_membership_generation'),
    acceptedByUserId: text('accepted_by_user_id'),
    promisedAmountMicroUsd: bigint('promised_amount_micro_usd', { mode: 'number' }),
    promisedPeriod: text('promised_period'),
    targetTeamId: text('target_team_id'),
    /** phone | email | public_code — at least one identifier binding required at accept time */
    identifierType: text('identifier_type').notNull(),
    identifierValue: text('identifier_value').notNull(),
    /** admin | member */
    role: text('role').notNull().default('member'),
    token: text('token')
      .$defaultFn(() => createNanoId(32)())
      .notNull(),
    /** pending | accepted | expired | revoked | rejected */
    status: text('status').notNull().default('pending'),
    invitedByUserId: text('invited_by_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('organization_invites_token_uidx').on(t.token),
    index('organization_invites_org_id_idx').on(t.orgId),
    index('organization_invites_identifier_idx').on(t.identifierType, t.identifierValue),
  ],
);

export type OrganizationInviteItem = typeof organizationInvites.$inferSelect;
export type NewOrganizationInvite = typeof organizationInvites.$inferInsert;
