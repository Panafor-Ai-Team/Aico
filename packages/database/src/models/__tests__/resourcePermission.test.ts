// @vitest-environment node
import { sql, TransactionRollbackError } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../core/getTestDB';
import {
  isResourceAccessLevelAllowed,
  resourcePermissions,
  users,
  workspaces,
} from '../../schemas';
import type { LobeChatDatabase } from '../../type';
import { ResourcePermissionModel } from '../resourcePermission';
import { WorkspaceMemberModel } from '../workspaceMember';

const serverDB: LobeChatDatabase = await getTestDB();

const ownerId = 'rp-test-owner';
const wsId = 'rp-test-ws';
const wsId2 = 'rp-test-ws-2';
const agentId = 'rp-test-agent';

const model = new ResourcePermissionModel(serverDB, wsId);

beforeEach(async () => {
  await serverDB.delete(users);
  await serverDB.delete(workspaces);
  await serverDB.insert(users).values([{ fullName: 'Owner', id: ownerId }]);
  await serverDB.insert(workspaces).values([
    { id: wsId, name: 'WS', primaryOwnerId: ownerId, slug: 'rp-ws' },
    { id: wsId2, name: 'WS2', primaryOwnerId: ownerId, slug: 'rp-ws-2' },
  ]);
});

afterEach(async () => {
  await serverDB.delete(resourcePermissions);
  await serverDB.delete(workspaces);
  await serverDB.delete(users);
});

describe('ResourcePermissionModel', () => {
  it.each([
    ['agent', 'edit'],
    ['agentGroup', 'edit'],
    ['document', 'view'],
  ] as const)(
    'falls back to %s-specific default %s without a row',
    async (resourceType, expected) => {
      expect(await model.getAccessLevel(resourceType, agentId)).toBeNull();
      expect(await model.getEffectiveAccessLevel(resourceType, agentId)).toBe(expected);
    },
  );

  it.each([
    ['agent', 'view'],
    ['agent', 'use'],
    ['agent', 'edit'],
    ['agentGroup', 'view'],
    ['agentGroup', 'use'],
    ['agentGroup', 'edit'],
    ['document', 'view'],
    ['document', 'edit'],
  ] as const)('explicitly stores %s %s access', async (resourceType, accessLevel) => {
    await model.setAccessLevel(resourceType, agentId, accessLevel, ownerId);

    expect(await model.getAccessLevel(resourceType, agentId)).toBe(accessLevel);
    expect(await model.getEffectiveAccessLevel(resourceType, agentId)).toBe(accessLevel);
  });

  it.each([
    ['agent', 'use', true],
    ['agent', 'view', true],
    ['agentGroup', 'use', true],
    ['agentGroup', 'view', true],
    ['document', 'view', true],
    ['document', 'use', false],
  ] as const)('validates %s %s as %s', (resourceType, accessLevel, expected) => {
    expect(isResourceAccessLevelAllowed(resourceType, accessLevel)).toBe(expected);
  });

  it('keeps an explicit row when setting edit', async () => {
    await model.setAccessLevel('agent', agentId, 'use', ownerId);
    await model.setAccessLevel('agent', agentId, 'edit', ownerId);

    expect(await model.getAccessLevel('agent', agentId)).toBe('edit');
    const rows = await serverDB.select().from(resourcePermissions);
    expect(rows).toHaveLength(1);
  });

  it('set is idempotent and updates the access level on conflict', async () => {
    await model.setAccessLevel('agent', agentId, 'edit', ownerId);
    await model.setAccessLevel('agent', agentId, 'use', ownerId);

    expect(await model.getAccessLevel('agent', agentId)).toBe('use');
    const rows = await serverDB.select().from(resourcePermissions);
    expect(rows).toHaveLength(1);
  });

  it('is isolated per workspace and per resource type', async () => {
    await model.setAccessLevel('agent', agentId, 'use', ownerId);

    const otherWs = new ResourcePermissionModel(serverDB, wsId2);
    expect(await otherWs.getAccessLevel('agent', agentId)).toBeNull();
    expect(await model.getAccessLevel('agentGroup', agentId)).toBeNull();
  });

  it('keeps workspace writes and individual grants separate across the 0147 index change', async () => {
    // Roll back the index change too, so the other tests still use the legacy schema.
    try {
      await serverDB.transaction(async (tx) => {
        const db = tx as LobeChatDatabase;
        const permissions = new ResourcePermissionModel(db, wsId);
        const members = new WorkspaceMemberModel(db, ownerId);
        const memberId = 'rp-bridge-member';
        await tx.insert(users).values({ id: memberId });
        await members.addMember({ userId: memberId, workspaceId: wsId });
        await permissions.setAccessLevel('agent', agentId, 'edit', ownerId);
        await tx.execute(
          sql`ALTER TABLE resource_permissions ADD COLUMN IF NOT EXISTS user_id text`,
        );
        await tx.execute(sql`DROP INDEX resource_permissions_workspace_resource_unique`);
        await tx.execute(sql`
          CREATE UNIQUE INDEX resource_permissions_workspace_resource_unique
            ON resource_permissions (workspace_id, resource_type, resource_id) WHERE user_id IS NULL
        `);
        await permissions.setAccessLevel('agent', agentId, 'view', ownerId);
        await tx.execute(sql`
          INSERT INTO resource_permissions (workspace_id, resource_type, resource_id, user_id, access_level)
          VALUES (${wsId}, 'agent', ${agentId}, ${memberId}, 'edit'),
                 (${wsId}, 'agent', 'only-member', ${memberId}, 'edit'),
                 (${wsId2}, 'agent', ${agentId}, ${memberId}, 'edit')
        `);
        expect(await permissions.getAccessLevel('agent', 'only-member')).toBeNull();
        await permissions.setAccessLevel('agent', agentId, 'use', ownerId);
        expect(await permissions.getAccessLevel('agent', agentId)).toBe('use');
        expect(await tx.select().from(resourcePermissions)).toHaveLength(4);
        await members.removeMember(wsId, memberId);
        expect(await tx.select().from(resourcePermissions)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ accessLevel: 'use', workspaceId: wsId }),
            expect.objectContaining({ accessLevel: 'edit', workspaceId: wsId2 }),
          ]),
        );
        expect(await tx.select().from(resourcePermissions)).toHaveLength(2);
        tx.rollback();
      });
    } catch (error) {
      if (!(error instanceof TransactionRollbackError)) throw error;
    }
  });

  it('removeAll clears every row of a resource', async () => {
    await model.setAccessLevel('agent', agentId, 'use', ownerId);
    await model.removeAll('agent', agentId);

    expect(await model.getAccessLevel('agent', agentId)).toBeNull();
  });
});
