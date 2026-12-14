import { randomUUID } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { z } from 'zod';

import type { ComputerTool } from './device/computer';
import { isPathInside, type SystemPermissionGate } from './device/permissions';

export type LocalMcpServerConfig =
  | {
      args?: string[];
      command: string;
      env?: Record<string, string>;
      transport: 'stdio';
    }
  | {
      headers?: Record<string, string>;
      transport: 'http';
      url: string;
    };

export interface LocalMcpServerRecord {
  config: LocalMcpServerConfig;
  enabled: boolean;
  id: string;
  name: string;
  transport: 'http' | 'stdio';
  updatedAt: number;
}

export const localMcpTools: ComputerTool[] = [
  {
    function: {
      description: 'List locally configured MCP servers (stdio and HTTP) available to PanaBot.',
      name: 'local_mcp_list_servers',
      parameters: { additionalProperties: false, properties: {}, type: 'object' },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Connect to a configured local MCP server and list its callable tools and schemas.',
      name: 'local_mcp_list_tools',
      parameters: {
        additionalProperties: false,
        properties: { serverId: { type: 'string' } },
        required: ['serverId'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Execute a tool on a configured local MCP server (stdio or HTTP). Requires session approval unless Full Control is enabled.',
      name: 'local_mcp_call_tool',
      parameters: {
        additionalProperties: false,
        properties: {
          arguments: { type: 'object' },
          serverId: { type: 'string' },
          toolName: { type: 'string' },
        },
        required: ['arguments', 'serverId', 'toolName'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const mcpToolNames = new Set(localMcpTools.map((t) => t.function.name));

export function isLocalMcpTool(name: string): boolean {
  return mcpToolNames.has(name);
}

const BLOCKED_MCP_HOSTS = new Set([
  '0.0.0.0',
  '100.100.100.200',
  '169.254.169.254',
  '::',
  '::ffff:169.254.169.254',
  '::ffff:a9fe:a9fe',
  'fd00:ec2::254',
  'metadata.google.internal',
]);
const MCP_CLIENT_TIMEOUT_MS = 30_000;
const MAX_SKILL_MD_BYTES = 256 * 1024;
const ENCRYPTED_PREFIX = 'enc:v1:';

function isSafeMcpHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replaceAll(/^\[|\]$/gu, '');
    if (
      BLOCKED_MCP_HOSTS.has(host) ||
      host.startsWith('169.254.') ||
      host.startsWith('::ffff:169.254.') ||
      host.startsWith('::ffff:a9fe:')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export interface SecretCodec {
  decrypt: (cipher: string) => string;
  encrypt: (plain: string) => string;
}

function getDefaultSecretCodec(): SecretCodec | undefined {
  try {
    const electron = require('electron') as {
      safeStorage?: {
        decryptString: (buf: Buffer) => string;
        encryptString: (text: string) => Buffer;
        isEncryptionAvailable: () => boolean;
      };
    };
    const storage = electron?.safeStorage;
    if (
      storage &&
      typeof storage.isEncryptionAvailable === 'function' &&
      storage.isEncryptionAvailable()
    ) {
      return {
        decrypt: (cipher: string) => storage.decryptString(Buffer.from(cipher, 'base64')),
        encrypt: (plain: string) => storage.encryptString(plain).toString('base64'),
      };
    }
  } catch {
    // Running outside Electron (e.g., vitest) — leave codec undefined.
  }
  return undefined;
}

function encryptRecordMap(
  map: Record<string, string> | undefined,
  codec: SecretCodec | undefined,
): Record<string, string> | undefined {
  if (!map || !codec) return map;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(map)) {
    out[key] = value.startsWith(ENCRYPTED_PREFIX)
      ? value
      : `${ENCRYPTED_PREFIX}${codec.encrypt(value)}`;
  }
  return out;
}

function decryptRecordMap(
  map: Record<string, string> | undefined,
  codec: SecretCodec | undefined,
): Record<string, string> | undefined {
  if (!map) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(map)) {
    if (value.startsWith(ENCRYPTED_PREFIX) && codec) {
      try {
        out[key] = codec.decrypt(value.slice(ENCRYPTED_PREFIX.length));
      } catch {
        out[key] = '';
      }
    } else {
      out[key] = value;
    }
  }
  return out;
}

const serverConfigSchema = z.discriminatedUnion('transport', [
  z
    .object({
      args: z.array(z.string().max(1000)).max(64).optional(),
      command: z.string().trim().min(1).max(512),
      env: z.record(z.string(), z.string()).optional(),
      transport: z.literal('stdio'),
    })
    .strict(),
  z
    .object({
      headers: z.record(z.string(), z.string()).optional(),
      transport: z.literal('http'),
      url: z
        .string()
        .url()
        .max(2048)
        .refine(isSafeMcpHttpUrl, { message: 'Unsupported or blocked MCP URL' }),
    })
    .strict(),
]);

export class LocalMcpRegistry {
  private readonly codec?: SecretCodec;

  constructor(
    private readonly db: DatabaseSync,
    codec?: SecretCodec,
  ) {
    this.codec = codec ?? getDefaultSecretCodec();
  }

  upsertServer(input: {
    config: LocalMcpServerConfig;
    enabled?: boolean;
    id?: string;
    name: string;
  }): LocalMcpServerRecord {
    const validated = serverConfigSchema.parse(input.config);
    const storedConfig: LocalMcpServerConfig =
      validated.transport === 'stdio'
        ? { ...validated, env: encryptRecordMap(validated.env, this.codec) }
        : { ...validated, headers: encryptRecordMap(validated.headers, this.codec) };
    const record: LocalMcpServerRecord = {
      config: validated,
      enabled: input.enabled ?? true,
      id: input.id || randomUUID(),
      name: input.name.trim().slice(0, 120),
      transport: validated.transport,
      updatedAt: Date.now(),
    };
    this.db
      .prepare(
        `INSERT INTO local_mcp_servers(id, name, transport, config, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, transport=excluded.transport, config=excluded.config, enabled=excluded.enabled, updated_at=excluded.updated_at`,
      )
      .run(
        record.id,
        record.name,
        record.transport,
        JSON.stringify(storedConfig),
        record.enabled ? 1 : 0,
        record.updatedAt,
      );
    return record;
  }

  listServers(): LocalMcpServerRecord[] {
    const rows = this.db
      .prepare(
        'SELECT id, name, transport, config, enabled, updated_at FROM local_mcp_servers ORDER BY updated_at DESC',
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => {
      const parsed = JSON.parse(String(row.config)) as LocalMcpServerConfig;
      const config: LocalMcpServerConfig =
        parsed.transport === 'stdio'
          ? { ...parsed, env: decryptRecordMap(parsed.env, this.codec) }
          : { ...parsed, headers: decryptRecordMap(parsed.headers, this.codec) };
      return {
        config,
        enabled: Number(row.enabled) === 1,
        id: String(row.id),
        name: String(row.name),
        transport: String(row.transport) as 'http' | 'stdio',
        updatedAt: Number(row.updated_at),
      };
    });
  }

  getServer(id: string): LocalMcpServerRecord | null {
    return this.listServers().find((s) => s.id === id) ?? null;
  }

  removeServer(id: string): boolean {
    return (
      Number(this.db.prepare('DELETE FROM local_mcp_servers WHERE id = ?').run(id).changes) > 0
    );
  }

  private async withClient<T>(
    server: LocalMcpServerRecord,
    work: (client: Client) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted();
    if (server.config.transport === 'http' && !isSafeMcpHttpUrl(server.config.url)) {
      throw new Error('PANABOT_BLOCKED_URL');
    }
    const client = new Client({ name: 'panabot-desktop', version: '1.0.0' }, { capabilities: {} });
    const transport =
      server.config.transport === 'stdio'
        ? new StdioClientTransport({
            args: server.config.args ?? [],
            command: server.config.command,
            env: server.config.env
              ? { ...(process.env as Record<string, string>), ...server.config.env }
              : undefined,
          })
        : new StreamableHTTPClientTransport(new URL(server.config.url), {
            requestInit: server.config.headers ? { headers: server.config.headers } : undefined,
          });
    const combined = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(MCP_CLIENT_TIMEOUT_MS)])
      : AbortSignal.timeout(MCP_CLIENT_TIMEOUT_MS);
    const onAbort = () => {
      void client.close().catch(() => {});
    };
    combined.addEventListener('abort', onAbort, { once: true });
    try {
      const result = await Promise.race([
        (async () => {
          await client.connect(transport);
          return await work(client);
        })(),
        new Promise<never>((_resolve, reject) => {
          if (combined.aborted) {
            reject(new Error('PANABOT_MCP_ABORTED'));
            return;
          }
          combined.addEventListener('abort', () => reject(new Error('PANABOT_MCP_ABORTED')), {
            once: true,
          });
        }),
      ]);
      return result;
    } finally {
      combined.removeEventListener('abort', onAbort);
      await client.close().catch(() => {});
    }
  }

  async listTools(serverId: string, signal?: AbortSignal) {
    const server = this.getServer(serverId);
    if (!server || !server.enabled) throw new Error('PANABOT_NOT_FOUND');
    return this.withClient(
      server,
      async (client) => {
        const { tools } = await client.listTools();
        return tools.slice(0, 100).map((t) => ({
          description: t.description ?? '',
          inputSchema: t.inputSchema ?? {},
          name: t.name,
        }));
      },
      signal,
    );
  }

  async callTool(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ) {
    const server = this.getServer(serverId);
    if (!server || !server.enabled) throw new Error('PANABOT_NOT_FOUND');
    return this.withClient(
      server,
      async (client) => {
        const result = await client.callTool({ arguments: args, name: toolName });
        return result;
      },
      signal,
    );
  }

  async executeAgentTool(
    name: string,
    rawArgs: string,
    gate: SystemPermissionGate | undefined,
    signal: AbortSignal,
  ): Promise<string> {
    signal.throwIfAborted();
    let raw: unknown;
    try {
      raw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    } catch {
      return JSON.stringify({ status: 'invalid_arguments' });
    }

    if (name === 'local_mcp_list_servers') {
      const servers = this.listServers()
        .filter((s) => s.enabled)
        .map(({ id, name: serverName, transport }) => ({ id, name: serverName, transport }));
      return JSON.stringify({ servers });
    }

    if (name === 'local_mcp_list_tools') {
      const parsed = z
        .object({ serverId: z.string().min(1) })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const server = this.getServer(parsed.data.serverId);
      if (!server || !server.enabled) return JSON.stringify({ status: 'not_found' });
      if (!gate) return JSON.stringify({ status: 'declined' });
      const allowed = await gate.authorize(
        {
          detail:
            server.config.transport === 'stdio'
              ? `${server.name} :: stdio ${server.config.command}`
              : `${server.name} :: http ${server.config.url}`,
          summary: `Connect and list tools on MCP server ${server.name}`,
          tier: 'shell_exec',
          tool: name,
        },
        signal,
      );
      if (!allowed) return JSON.stringify({ status: 'declined' });
      const tools = await this.listTools(parsed.data.serverId, signal);
      return JSON.stringify({ tools });
    }

    if (name === 'local_mcp_call_tool') {
      const parsed = z
        .object({
          arguments: z.record(z.string(), z.unknown()),
          serverId: z.string().min(1),
          toolName: z.string().min(1).max(200),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const server = this.getServer(parsed.data.serverId);
      if (!server || !server.enabled) return JSON.stringify({ status: 'not_found' });
      if (!gate) return JSON.stringify({ status: 'declined' });
      const allowed = await gate.authorize(
        {
          detail: `${server.name} :: ${parsed.data.toolName}\n${JSON.stringify(parsed.data.arguments).slice(0, 1000)}`,
          summary: `Run MCP tool ${parsed.data.toolName} on ${server.name}`,
          tier: 'shell_exec',
          tool: name,
        },
        signal,
      );
      if (!allowed) return JSON.stringify({ status: 'declined' });
      const res = await this.callTool(
        parsed.data.serverId,
        parsed.data.toolName,
        parsed.data.arguments,
        signal,
      );
      return JSON.stringify(res).slice(0, 24_000);
    }

    return JSON.stringify({ status: 'unknown_tool' });
  }
}

export interface LoadedSkillPackage {
  body: string;
  description: string;
  files: string[];
  name: string;
  rootDir: string;
}

/**
 * Load a multi-file Skill package directory (`SKILL.md` + bundled references/scripts).
 */
export async function loadSkillPackage(directory: string): Promise<LoadedSkillPackage> {
  const rootDir = path.resolve(directory);
  const skillFile = path.join(rootDir, 'SKILL.md');
  const info = await lstat(skillFile);
  if (info.isSymbolicLink() || !info.isFile()) throw new Error('PANABOT_INVALID_SKILL');
  if (info.size > MAX_SKILL_MD_BYTES) throw new Error('PANABOT_FILE_TOO_LARGE');
  if (!isPathInside(skillFile, rootDir)) throw new Error('PANABOT_INVALID_SKILL');
  const raw = await readFile(skillFile, 'utf8');
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u.exec(raw);
  let name = path.basename(directory);
  let description = '';
  let body = raw;
  if (fmMatch) {
    const header = fmMatch[1]!;
    body = fmMatch[2]!.trim();
    for (const line of header.split(/\r?\n/u)) {
      if (line.startsWith('name:')) {
        name = line
          .slice(5)
          .trim()
          .replaceAll(/^["']|["']$/gu, '');
      } else if (line.startsWith('description:')) {
        description = line
          .slice(12)
          .trim()
          .replaceAll(/^["']|["']$/gu, '');
      }
    }
  }
  const entries = await readdir(directory, { recursive: true });
  const files = entries
    .map((entry) => String(entry))
    .filter((entry) => !entry.startsWith('.') && entry !== 'SKILL.md')
    .slice(0, 100);
  return { body: body.slice(0, 32_000), description, files, name, rootDir: directory };
}
