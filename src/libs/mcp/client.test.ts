// @vitest-environment node
import { UnauthorizedError } from '@modelcontextprotocol/client';
import { describe, expect, it, vi } from 'vitest';

import { MCPClient } from './client';

const mocks = vi.hoisted(() => ({ connect: vi.fn() }));

vi.mock('@lobechat/mcp-elicitation', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    McpProtocolClient: vi.fn(function () {
      return {
        connect: mocks.connect,
        setNotificationHandler: vi.fn(),
      };
    }),
  };
});

describe('MCPClient.initialize', () => {
  it('reports an upstream 401 (UnauthorizedError) as AUTHORIZATION_ERROR', async () => {
    mocks.connect.mockRejectedValueOnce(new UnauthorizedError('invalid_token'));
    const client = new MCPClient({ name: 'x', type: 'http', url: 'https://mcp.example.com' });

    await expect(client.initialize()).rejects.toMatchObject({
      data: { type: 'AUTHORIZATION_ERROR' },
    });
  });

  it('classifies an SSRF-blocked network error whose message contains 401 as SSRF_BLOCKED', async () => {
    const blocked = new Error('SSRF blocked for request 401');
    mocks.connect.mockRejectedValueOnce(blocked);
    const client = new MCPClient({ name: 'x', type: 'http', url: 'https://mcp.example.com' });

    await expect(client.initialize()).rejects.toMatchObject({
      data: { type: 'SSRF_BLOCKED' },
    });
  });
});
