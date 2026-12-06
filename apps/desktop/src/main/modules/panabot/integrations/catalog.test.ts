import { describe, expect, it, vi } from 'vitest';

import { catalogApps, catalogTools } from './catalog';

function protocolFixture() {
  return vi.fn<typeof fetch>(async (_target, options) => {
    if (options?.method === 'DELETE') return new Response(null, { status: 204 });
    const rpc = JSON.parse(String(options?.body));
    switch (rpc.method) {
      case 'initialize': {
        return Response.json(
          {
            id: 1,
            jsonrpc: '2.0',
            result: { capabilities: { tools: {} }, protocolVersion: '2025-11-25' },
          },
          { headers: { 'mcp-session-id': 'fixture-session' } },
        );
      }
      case 'notifications/initialized': {
        return new Response(null, { status: 202 });
      }
      case 'tools/list': {
        const data =
          ': heartbeat\r\n\r\ndata: {"id":2,"result":{"tools":[{"name":"documents.search"},{"name":"fixture-secret"},{"name":"bad\\nname"}]}}\r\n\r\n';
        const body = new ReadableStream({
          start(controller) {
            const encoded = new TextEncoder().encode(data);
            controller.enqueue(encoded.subarray(0, 28));
            controller.enqueue(encoded.subarray(28));
            controller.close();
          },
        });
        return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
      }
      default: {
        throw new Error('unexpected call');
      }
    }
  });
}

describe('pinned desktop catalog and tool metadata', () => {
  it('ships stable public fields for 259 unique apps, with HTTP, local Figma, and inert process entries', () => {
    expect(catalogApps).toHaveLength(259);
    expect(new Set(catalogApps.map((app) => app.id)).size).toBe(259);
    expect(catalogApps.filter((app) => app.discoverable)).toHaveLength(251);
    expect(
      catalogApps
        .filter((app) => app.transport === 'stdio')
        .every((app) => !app.discoverable && !app.destination),
    ).toBe(true);
    expect(catalogApps.find((app) => app.id === 'figma')).toMatchObject({
      destination: '127.0.0.1:3845',
      fields: [],
    });
    expect(catalogApps.filter((app) => app.discoverable && app.fields.length > 0)).toHaveLength(
      236,
    );
    expect(catalogApps.every((app) => !('endpoint' in app))).toBe(true);
  });

  it('uses only the declared host, headers, and MCP handshake; never issues a tool call', async () => {
    const fetcher = protocolFixture();
    expect(
      await catalogTools('highlevel', ['fixture-secret', 'fixture-location'], fetcher),
    ).toEqual(['documents.search']);
    expect(
      fetcher.mock.calls.map(([, opts]) =>
        opts?.body ? JSON.parse(String(opts.body)).method : opts?.method,
      ),
    ).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'DELETE']);
    for (const [url, options] of fetcher.mock.calls) {
      expect(String(url)).toBe('https://services.leadconnectorhq.com/mcp');
      expect(options).toMatchObject({
        credentials: 'omit',
        headers: { Authorization: 'Bearer fixture-secret', locationId: 'fixture-location' },
        redirect: 'error',
      });
    }
    expect(fetcher.mock.calls[2][1]?.headers).toMatchObject({
      'Mcp-Session-Id': 'fixture-session',
    });
  });

  it('uses an explicitly selected scoped bearer for OAuth resources and no implicit auth for local or public servers', async () => {
    const resource = catalogApps.find((item) => item.fields.includes('OAuth access token'))!;
    const fetcher = protocolFixture();
    await catalogTools(resource.id, ['fixture-secret'], fetcher);
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).get('authorization')).toBe(
      'Bearer fixture-secret',
    );
    expect(new URL(String(fetcher.mock.calls[0][0])).host).toBe(resource.destination);
    for (const id of ['figma', 'context7']) {
      const publicTransport = protocolFixture();
      await catalogTools(id, [], publicTransport);
      expect(new Headers(publicTransport.mock.calls[0][1]?.headers).has('authorization')).toBe(
        false,
      );
    }
  });

  it('rejects missing/extra inputs, process entries and unknown URLs before any request', async () => {
    const fetcher = protocolFixture();
    for (const [id, secrets] of [
      ['highlevel', ['one']],
      ['highlevel', ['two\nheaders', 'location']],
      ['figma', ['secret']],
      ['obsidian', []],
      ['https://example.invalid', []],
    ] as const)
      await expect(catalogTools(id, secrets, fetcher)).rejects.toThrow('PANABOT_');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('hides remote errors and credentials, caps response bytes, and accepts denial without probing further', async () => {
    const auth = vi.fn<typeof fetch>(
      async () => new Response('server-private-body', { status: 401 }),
    );
    await expect(catalogTools('context7', [], auth)).rejects.toThrow(/^PANABOT_PROVIDER_AUTH$/);
    expect(auth).toHaveBeenCalledTimes(1);
    const huge = vi.fn<typeof fetch>(async () => new Response('x'.repeat(524_289)));
    await expect(catalogTools('context7', [], huge)).rejects.toThrow(/^PANABOT_PROVIDER_RESPONSE$/);
    const failed = vi.fn<typeof fetch>(async () => {
      throw new Error('secret reflected in an error');
    });
    await expect(catalogTools('context7', [], failed)).rejects.toThrow(
      /^PANABOT_PROVIDER_RESPONSE$/,
    );
  });
});

describe('the pinned Svelte documentation read', () => {
  async function read(tool: unknown) {
    const fetcher = vi.fn<typeof fetch>(async (_url, options) => {
      const message = JSON.parse(String(options?.body));
      if (message.method === 'initialize')
        return Response.json({
          id: 1,
          result: { protocolVersion: '2025-11-25', capabilities: { tools: {} } },
        });
      if (message.method === 'notifications/initialized')
        return new Response(null, { status: 202 });
      if (message.method === 'tools/list')
        return Response.json({ id: 2, result: { tools: [tool] } });
      expect(message).toMatchObject({
        id: 3,
        method: 'tools/call',
        params: { name: 'list-sections', arguments: {} },
      });
      return Response.json({
        id: 3,
        result: {
          content: [
            { type: 'text', text: 'Routing and forms' },
            { type: 'image', data: 'ignored' },
          ],
        },
      });
    });
    const { catalogRead } = await import('./catalog');
    return { call: () => catalogRead('svelte', fetcher), fetcher };
  }
  it('calls only the no-argument read after discovery and returns plain text', async () => {
    const fixture = await read({
      name: 'list-sections',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
    });
    expect(await fixture.call()).toEqual(['Routing and forms']);
    expect(
      fixture.fetcher.mock.calls.every(
        ([target]) => String(target) === 'https://mcp.svelte.dev/mcp',
      ),
    ).toBe(true);
  });
  it('fails closed for a missing tool, an unexpected argument, write annotation or different service', async () => {
    for (const tool of [
      { name: 'shell' },
      {
        name: 'list-sections',
        inputSchema: { type: 'object', properties: { command: { type: 'string' } } },
      },
      {
        name: 'list-sections',
        inputSchema: { type: 'object', properties: {} },
        annotations: { destructiveHint: true },
      },
    ]) {
      const fixture = await read(tool);
      await expect(fixture.call()).rejects.toThrow('PANABOT_CATALOG_UNAVAILABLE');
      expect(fixture.fetcher).toHaveBeenCalledTimes(3);
    }
    const { catalogRead } = await import('./catalog');
    expect(() => catalogRead('context7', vi.fn())).toThrow('PANABOT_CATALOG_UNAVAILABLE');
  });
});
