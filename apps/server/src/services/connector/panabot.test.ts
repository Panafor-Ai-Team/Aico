// @vitest-environment node
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { ConnectorModel } from '@/database/models/connector';
import { ConnectorToolModel } from '@/database/models/connectorTool';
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
