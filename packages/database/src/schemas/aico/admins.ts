import { boolean, index, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

import { idGenerator } from '../../utils/idGenerator';
import { createdAt, timestamptz, updatedAt } from '../_helpers';
import { users } from '../user';

export const platformAdmins = pgTable(
  'platform_admins',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('platformAdmins'))
      .notNull()
      .primaryKey(),
    userId: text('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('platform_admins_user_id_uidx').on(t.userId)],
);

export type PlatformAdminItem = typeof platformAdmins.$inferSelect;
export type NewPlatformAdmin = typeof platformAdmins.$inferInsert;

/**
 * Operator identity for the control-plane admin (adchat).
 * Email is unique among operators only — it may match a chat `users.email`
 * with a different password.
 */
export const platformAdminUsers = pgTable(
  'platform_admin_users',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('platformAdminUsers'))
      .notNull()
      .primaryKey(),
    email: text('email').notNull(),
    name: text('name'),
    passwordHash: text('password_hash').notNull(),
    banned: boolean('banned').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('platform_admin_users_email_uidx').on(t.email)],
);

export type PlatformAdminUserItem = typeof platformAdminUsers.$inferSelect;
export type NewPlatformAdminUser = typeof platformAdminUsers.$inferInsert;

export const platformAdminSessions = pgTable(
  'platform_admin_sessions',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('platformAdminSessions'))
      .notNull()
      .primaryKey(),
    adminUserId: text('admin_user_id')
      .references(() => platformAdminUsers.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('platform_admin_sessions_token_hash_uidx').on(t.tokenHash),
    index('platform_admin_sessions_admin_user_id_idx').on(t.adminUserId),
    index('platform_admin_sessions_expires_at_idx').on(t.expiresAt),
  ],
);

export type PlatformAdminSessionItem = typeof platformAdminSessions.$inferSelect;
export type NewPlatformAdminSession = typeof platformAdminSessions.$inferInsert;
