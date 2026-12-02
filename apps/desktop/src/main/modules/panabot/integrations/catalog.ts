import type { CatalogApp } from '~common/panabot/integrations';

import source from '../../../../../resources/panabot/catalog.json';

const endpoints = new Map(source.apps.map((entry) => [entry.id, entry]));
const permittedHeaders = new Set([
  'Authorization',
  'X-Api-Key',
  'x-consumer-api-key',
  'X-CMC-MCP-API-KEY',
  'locationId',
]);

function destination(entry: (typeof source.apps)[number]) {
  if (entry.transport !== 'http' || !entry.endpoint) return null;
  const url = new URL(entry.endpoint);
  if (url.username || url.password || url.search || url.hash) return null;
  if (
    entry.id === 'figma' &&
    entry.endpoint === 'http://127.0.0.1:3845/mcp' &&
    !entry.fields?.length
  )
    return url;
  return url.protocol === 'https:' &&
    !url.port &&
    !url.hostname.endsWith('.localhost') &&
    url.hostname !== 'localhost'
    ? url
    : null;
}

export const catalogApps: CatalogApp[] = source.apps.map((entry) => {
  const url = destination(entry);
  return {
    authentication: entry.authentication,
    category: entry.category,
    destination: url?.host ?? null,
    discoverable: Boolean(url),
    fields: (entry.fields ?? []).map((field) => field.label),
    id: entry.id,
    name: entry.name,
    transport: entry.transport as CatalogApp['transport'],
  };
});

const supportedProtocols = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);
type RpcEnvelope = { error?: unknown; id?: number; result?: Record<string, unknown> };

async function receive(response: Response, id: number): Promise<Record<string, unknown>> {
  if (response.status === 401 || response.status === 403) throw new Error('PANABOT_PROVIDER_AUTH');
  if (response.status === 429) throw new Error('PANABOT_PROVIDER_LIMIT');
  if (!response.ok || !response.body) throw new Error('PANABOT_PROVIDER_RESPONSE');
  const reader = response.body.getReader();
  const stream = response.headers.get('content-type')?.startsWith('text/event-stream');
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  const resultOf = (data: string) => {
    const envelope: RpcEnvelope = JSON.parse(data);
    if (envelope.id !== id) return null;
    if (envelope.error || !envelope.result || typeof envelope.result !== 'object')
      throw new Error('PANABOT_PROVIDER_RESPONSE');
    return envelope.result;
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (value) {
        size += value.byteLength;
        text += decoder.decode(value, { stream: true });
      }
      if (size > 512 * 1024) throw new Error('PANABOT_PROVIDER_RESPONSE');
      if (done) text += decoder.decode();
      if (stream) {
        let match: RegExpExecArray | null;
        while ((match = /\r?\n\r?\n/.exec(text))) {
          const event = text.slice(0, match.index);
          text = text.slice(match.index + match[0].length);
          const body = event
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n');
          const result = body && resultOf(body);
          if (result) return result;
        }
      } else if (done) {
        const result = resultOf(text);
        if (result) return result;
      }
      if (done) throw new Error('PANABOT_PROVIDER_RESPONSE');
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Callers select one of two fixed exchanges; the optional read is pinned to Svelte's zero-argument documentation index. */
async function exchange(
  id: string,
  values: readonly string[] = [],
  fetcher: typeof fetch = fetch,
  abort?: AbortSignal,
  readSvelte = false,
): Promise<string[]> {
  const entry = endpoints.get(id);
  const url = entry && destination(entry);
  if (!entry || !url) throw new Error('PANABOT_CATALOG_UNAVAILABLE');
  const fields = entry.fields ?? [];
  if (values.length !== fields.length) throw new Error('PANABOT_PROVIDER_AUTH');
  const headers: Record<string, string> = {
    'Accept': 'application/json, text/event-stream',
    'Content-Type': 'application/json',
  };
  for (const [index, field] of fields.entries()) {
    if (!permittedHeaders.has(field.header) || (field.prefix !== '' && field.prefix !== 'Bearer '))
      throw new Error('PANABOT_CATALOG_UNAVAILABLE');
    if (typeof values[index] !== 'string' || !/^[\x21-\x7E]{1,8192}$/.test(values[index]))
      throw new Error('PANABOT_PROVIDER_AUTH');
    headers[field.header] = field.prefix + values[index];
  }
  const timeout = AbortSignal.timeout(12_000);
  const signal = abort ? AbortSignal.any([abort, timeout]) : timeout;
  const post = (message: object) =>
    fetcher(url, {
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      credentials: 'omit',
      headers: { ...headers },
      method: 'POST',
      redirect: 'error',
      signal,
    });
  try {
    const start = await post({
      id: 1,
      method: 'initialize',
      params: {
        capabilities: {},
        clientInfo: { name: 'PanaChat Desktop', version: '1' },
        protocolVersion: '2025-11-25',
      },
    });
    if (start.status === 401 || start.status === 403) throw new Error('PANABOT_PROVIDER_AUTH');
    const hello = await receive(start, 1);
    if (typeof hello.protocolVersion !== 'string' || !supportedProtocols.has(hello.protocolVersion))
      throw new Error('PANABOT_PROVIDER_RESPONSE');
    headers['MCP-Protocol-Version'] = hello.protocolVersion;
    const session = start.headers.get('mcp-session-id');
    if (session) {
      if (!/^[\x21-\x7E]{1,256}$/.test(session)) throw new Error('PANABOT_PROVIDER_RESPONSE');
      headers['Mcp-Session-Id'] = session;
    }
    const ready = await post({ method: 'notifications/initialized' });
    await ready.body?.cancel();
    if (!ready.ok)
      throw new Error(
        ready.status === 401 || ready.status === 403
          ? 'PANABOT_PROVIDER_AUTH'
          : 'PANABOT_PROVIDER_RESPONSE',
      );
    if (
      !hello.capabilities ||
      typeof hello.capabilities !== 'object' ||
      !('tools' in hello.capabilities)
    )
      return [];
    const data = await receive(await post({ id: 2, method: 'tools/list', params: {} }), 2);
    if (!Array.isArray(data.tools)) throw new Error('PANABOT_PROVIDER_RESPONSE');
    if (readSvelte) {
      const item = data.tools.find((tool) => tool?.name === 'list-sections');
      const schema = item?.inputSchema;
      if (
        !item ||
        schema?.type !== 'object' ||
        !schema.properties ||
        typeof schema.properties !== 'object' ||
        Array.isArray(schema.properties) ||
        Object.keys(schema.properties).length !== 0 ||
        (schema.additionalProperties !== undefined && schema.additionalProperties !== false) ||
        (schema.required !== undefined &&
          (!Array.isArray(schema.required) || schema.required.length)) ||
        Object.keys(schema).some(
          (name) =>
            ![
              '$schema',
              'type',
              'properties',
              'required',
              'additionalProperties',
              'description',
              'title',
            ].includes(name),
        ) ||
        item.annotations?.readOnlyHint === false ||
        item.annotations?.destructiveHint === true
      )
        throw new Error('PANABOT_CATALOG_UNAVAILABLE');
      const content = await receive(
        await post({
          id: 3,
          method: 'tools/call',
          params: { name: 'list-sections', arguments: {} },
        }),
        3,
      );
      if (content.isError || !Array.isArray(content.content))
        throw new Error('PANABOT_PROVIDER_RESPONSE');
      return content.content
        .slice(0, 4)
        .flatMap((part) =>
          part?.type === 'text' && typeof part.text === 'string'
            ? [
                part.text
                  .slice(0, 3000)
                  .replaceAll(/\p{Cc}/gu, (character: string) =>
                    ['\r', '\n', '\t'].includes(character) ? character : '',
                  ),
              ]
            : [],
        );
    }
    return data.tools
      .slice(0, 100)
      .map((tool: unknown) => {
        const name = tool && typeof tool === 'object' && 'name' in tool ? tool.name : null;
        return typeof name === 'string' &&
          !values.some((value) => name.includes(value)) &&
          /^[\w.:/-]{1,128}$/.test(name)
          ? name
          : '';
      })
      .filter(Boolean);
  } catch (error) {
    if (
      error instanceof Error &&
      ['PANABOT_PROVIDER_AUTH', 'PANABOT_PROVIDER_LIMIT', 'PANABOT_CATALOG_UNAVAILABLE'].includes(
        error.message,
      )
    )
      throw error;
    // eslint-disable-next-line preserve-caught-error -- Provider errors may reflect authorization values.
    throw new Error('PANABOT_PROVIDER_RESPONSE');
  } finally {
    if (headers['Mcp-Session-Id'] && !signal.aborted) {
      try {
        const response = await fetcher(url, {
          credentials: 'omit',
          headers,
          method: 'DELETE',
          redirect: 'error',
          signal,
        });
        await response.body?.cancel();
      } catch {
        /* The server also expires unclaimed sessions. */
      }
    }
  }
}

export function catalogTools(
  id: string,
  values: readonly string[] = [],
  fetcher: typeof fetch = fetch,
  abort?: AbortSignal,
) {
  return exchange(id, values, fetcher, abort);
}

export function catalogRead(id: string, fetcher: typeof fetch = fetch, abort?: AbortSignal) {
  if (id !== 'svelte') throw new Error('PANABOT_CATALOG_UNAVAILABLE');
  return exchange('svelte', [], fetcher, abort, true);
}
