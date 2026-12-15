import { getOfficialMcpServerById } from '@lobechat/const';
import { describe, expect, it } from 'vitest';

import type { ToolStoreState } from '../../initialState';
import { connectorSelectors } from './selectors';

describe('a public MCP installed from Apps', () => {
  const identifier = 'context7';
  const connected = {
    identifier,
    mcpConnectionType: 'http',
    mcpServerUrl: getOfficialMcpServerById(identifier)!.url,
    sourceType: 'custom',
    status: 'connected',
  };
  const find = (changes: Record<string, unknown>, url = connected.mcpServerUrl) =>
    connectorSelectors.connectedPublicMcp(
      identifier,
      url,
    )({ connectors: [{ ...connected, ...changes }] } as unknown as ToolStoreState);

  it('reuses the existing shared vendor connector', () =>
    expect(find({})).toMatchObject(connected));
  it('reuses a vendor-authorized Apps connector at the identical address', () => {
    const server = getOfficialMcpServerById('affinity')!;
    const authorized = { ...connected, identifier: server.identifier, mcpServerUrl: server.url };
    expect(
      connectorSelectors.connectedPublicMcp(
        server.identifier,
        server.url,
      )({
        connectors: [authorized],
      } as unknown as ToolStoreState),
    ).toBe(authorized);
  });

  it('does not hide an independent catalog entry with a colliding id', () => {
    expect(find({}, 'https://configured.example.com/context7')).toBeUndefined();
  });
  it.each([
    { visibility: 'private' },
    { sourceType: 'marketplace' },
    { status: 'error' },
    { agentId: 'agent' },
    { mcpConnectionType: 'stdio' },
    { mcpServerUrl: 'https://example.org/mcp' },
  ])('does not claim an unrelated or incomplete install %o', (changes) =>
    expect(find(changes)).toBeUndefined(),
  );
});
