import { describe, expect, it } from 'vitest';

import { readCompatibleConnectorTools } from './connectorCompatibility';

const tool = (toolName: string) => ({
  crudType: 'read',
  id: '6f01b042-de34-43dc-a6d0-2317fd0bea83',
  permission: 'auto',
  toolName,
});

const connector = (extra: Record<string, unknown> = {}) => ({
  identifier: 'googlecalendar',
  isEnabled: true,
  metadata: { composio: { connectedAccountId: 'acc-1' } },
  name: 'Google Calendar',
  status: 'connected',
  tools: [tool('GOOGLECALENDAR_LIST_EVENTS')],
  ...extra,
});

describe('readCompatibleConnectorTools (QA C01/C04)', () => {
  it('includes workspace connectors so team calendars are visible to PanaBot', () => {
    const tools = readCompatibleConnectorTools([connector({ workspaceId: 'ws-1' })]);
    expect(tools.map((t) => t.name)).toEqual(['GOOGLECALENDAR_LIST_EVENTS']);
    expect(tools[0]?.transport).toBe('composio');
  });

  it('still excludes agent-scoped and agent-mounted connectors', () => {
    expect(readCompatibleConnectorTools([connector({ agentId: 'agent-1' })])).toEqual([]);
    expect(
      readCompatibleConnectorTools([
        connector({
          metadata: { composio: { connectedAccountId: 'acc-1' }, mountedByAgentId: 'a1' },
        }),
      ]),
    ).toEqual([]);
    expect(readCompatibleConnectorTools([connector({})]).length).toBe(1);
  });
});
