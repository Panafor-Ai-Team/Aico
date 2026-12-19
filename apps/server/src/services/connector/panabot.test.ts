// @vitest-environment node
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { ConnectorModel } from '@/database/models/connector';
import { ConnectorToolModel } from '@/database/models/connectorTool';
import { OrganizationModel } from '@/database/models/organization';
import { users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';
import { mcpService } from '@/server/services/mcp';

import { PanabotConnectors } from './panabot';

let db: LobeChatDatabase;

beforeAll(async () => {
  db = await getTestDB();
});

afterEach(() => vi.restoreAllMocks());

it('uses the PanaChat connector, enforces approval changes and isolates the account', async () => {
  const userId = 'panabot-shared-connector-owner';
  const otherId = 'panabot-shared-connector-outsider';
  await db
    .insert(users)
    .values([{ id: userId }, { id: otherId }])
    .onConflictDoNothing();
  const key = await crypto.subtle.generateKey({ length: 256, name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
  const vault = new KeyVaultsGateKeeper(key);
  vi.spyOn(KeyVaultsGateKeeper, 'initWithEnvKey').mockResolvedValue(vault);
  const settings = new ConnectorModel(db, userId, undefined, vault);
  const connector = await settings.create({
    credentials: JSON.stringify({ token: 'private-fixture-token', type: 'bearer' }),
    identifier: 'panabot-shared-demo',
    isEnabled: true,
    mcpConnectionType: 'http',
    mcpServerUrl: 'https://mcp.example.com/tools',
    name: 'Shared tasks',
    sourceType: 'custom',
    status: 'connected',
  });
  const tools = new ConnectorToolModel(db, userId);
  try {
    await tools.upsertMany(connector.id, [
      {
        crudType: 'write',
        defaultPermission: 'needs_approval',
        inputSchema: { type: 'object' },
        toolName: 'create_task',
      },
    ]);
    const shared = new PanabotConnectors(db, userId);
    const connected = await shared.listConnected(null);
    expect(connected).toEqual([
      {
        identifier: 'panabot-shared-demo',
        name: 'Shared tasks',
        sampleTools: ['create_task'],
        toolCount: 1,
      },
    ]);
    expect(JSON.stringify(connected)).not.toContain('private-fixture-token');
    const [tool] = await shared.search(null, 'shared create_task');
    expect(tool).toMatchObject({ connector: 'Shared tasks', requiresApproval: true });
    expect(JSON.stringify(tool)).not.toContain('private-fixture-token');
    const params = { args: { title: 'Fixture only' }, organizationId: null, toolId: tool.id };
    const remote = vi
      .spyOn(mcpService, 'callTool')
      .mockResolvedValue({ content: [{ text: 'Created', type: 'text' }] });
    await expect(shared.call(params)).resolves.toMatchObject({ status: 'approval_required' });
    const other = new PanabotConnectors(db, otherId);
    await expect(other.call({ ...params, approved: true })).resolves.toEqual({
      status: 'unavailable',
    });
    await expect(other.search(null, '')).resolves.toEqual([]);
    await expect(shared.search('foreign-organization', '')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(remote).not.toHaveBeenCalled();
    await expect(shared.call({ ...params, approved: true })).resolves.toEqual({
      content: expect.stringContaining('Created'),
      status: 'completed',
    });
    expect(remote).toHaveBeenCalledOnce();
    expect(remote).toHaveBeenCalledWith(
      expect.objectContaining({
        clientParams: expect.objectContaining({
          auth: { token: 'private-fixture-token', type: 'bearer' },
        }),
        toolName: 'create_task',
      }),
    );
    await tools.updatePermission(tool.id, 'disabled');
    await expect(shared.search(null, '')).resolves.toEqual([]);
    await expect(shared.call({ ...params, approved: true })).resolves.toEqual({
      status: 'unavailable',
    });
    expect(remote).toHaveBeenCalledOnce();
    await tools.updatePermission(tool.id, 'auto');
    await settings.update(connector.id, { metadata: { mountedByAgentId: 'another-agent' } });
    await expect(shared.search(null, '')).resolves.toEqual([]);
    await expect(shared.call(params)).resolves.toEqual({ status: 'unavailable' });
  } finally {
    await settings.delete(connector.id);
  }
});

it('QA A04: member writes on a workspace connector are denied under admins_only, reads allowed', async () => {
  const ownerId = 'panabot-a04-owner';
  const memberId = 'panabot-a04-member';
  await db
    .insert(users)
    .values([{ id: ownerId }, { id: memberId }])
    .onConflictDoNothing();
  const key = await crypto.subtle.generateKey({ length: 256, name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
  const vault = new KeyVaultsGateKeeper(key);
  vi.spyOn(KeyVaultsGateKeeper, 'initWithEnvKey').mockResolvedValue(vault);

  const orgModel = new OrganizationModel(db);
  const org = await orgModel.createOrganization({ name: 'A04 Org', ownerUserId: ownerId });
  const invite = await orgModel.createInvite({
    identifierType: 'email',
    identifierValue: 'a04-member@example.com',
    invitedByUserId: ownerId,
    orgId: org.id,
    role: 'member',
  });
  await orgModel.acceptInvite({
    email: 'a04-member@example.com',
    token: invite.token,
    userId: memberId,
  });
  const { workspaceMembers, workspaces: workspacesTable } =
    await import('@/database/schemas/workspace');
  const [workspaceRow] = await db
    .insert(workspacesTable)
    .values({
      name: org.name,
      primaryOwnerId: ownerId,
      settings: { connector: { memberManage: 'admins_only' } },
      slug: org.slug,
    })
    .returning();
  await db.insert(workspaceMembers).values([
    { role: 'owner', userId: ownerId, workspaceId: workspaceRow.id },
    { role: 'member', userId: memberId, workspaceId: workspaceRow.id },
  ]);
  const workspace = workspaceRow;

  const settings = new ConnectorModel(db, ownerId, workspace!.id, vault);
  const connector = await settings.create({
    credentials: JSON.stringify({ token: 'private-fixture-token', type: 'bearer' }),
    identifier: 'panabot-a04-demo',
    isEnabled: true,
    mcpConnectionType: 'http',
    mcpServerUrl: 'https://mcp.example.com/tools',
    name: 'Team tasks',
    sourceType: 'custom',
    status: 'connected',
  });
  const tools = new ConnectorToolModel(db, ownerId, workspace!.id);
  try {
    await tools.upsertMany(connector.id, [
      {
        crudType: 'write',
        defaultPermission: 'auto',
        inputSchema: { type: 'object' },
        toolName: 'create_task',
      },
      {
        crudType: 'read',
        defaultPermission: 'auto',
        inputSchema: { type: 'object' },
        toolName: 'list_tasks',
      },
    ]);
    const remote = vi
      .spyOn(mcpService, 'callTool')
      .mockResolvedValue({ content: [{ text: 'Done', type: 'text' }] });
    const member = new PanabotConnectors(db, memberId);

    // Offer-level: the write tool is hidden, the read tool stays.
    const found = await member.search(org.id, 'task');
    expect(found.map((t) => t.name)).toContain('list_tasks');
    expect(found.map((t) => t.name)).not.toContain('create_task');

    const [writeTool] = await new PanabotConnectors(db, ownerId).search(org.id, 'create_task');
    expect(writeTool).toBeTruthy();
    await expect(
      member.call({ approved: true, args: {}, organizationId: org.id, toolId: writeTool.id }),
    ).resolves.toMatchObject({ status: 'forbidden' });
    expect(remote).not.toHaveBeenCalled();

    const [readTool] = found;
    await expect(
      member.call({ approved: true, args: {}, organizationId: org.id, toolId: readTool.id }),
    ).resolves.toMatchObject({ status: 'completed' });

    // The owner is unaffected by the policy.
    await expect(
      new PanabotConnectors(db, ownerId).call({
        approved: true,
        args: {},
        organizationId: org.id,
        toolId: writeTool.id,
      }),
    ).resolves.toMatchObject({ status: 'completed' });
  } finally {
    await settings.delete(connector.id);
  }
});
