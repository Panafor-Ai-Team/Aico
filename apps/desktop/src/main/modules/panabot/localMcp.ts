import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';

import type { ComputerTool } from './device/computer';
import type { SystemPermissionGate } from './device/permissions';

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
      url: z.string().url().max(2048),
    })
    .strict(),
]);

export class LocalMcpRegistry {
  constructor(private readonly db: DatabaseSync) {}

  upsertServer(input: {
    config: LocalMcpServerConfig;
    enabled?: boolean;
    id?: string;
    name: string;
  }): LocalMcpServerRecord {
    const validated = serverConfigSchema.parse(input.config);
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
        JSON.stringify(record.config),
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
    return rows.map((row) => ({
      config: JSON.parse(String(row.config)) as LocalMcpServerConfig,
      enabled: Number(row.enabled) === 1,
      id: String(row.id),
      name: String(row.name),
      transport: String(row.transport) as 'http' | 'stdio',
      updatedAt: Number(row.updated_at),
    }));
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
  ): Promise<T> {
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
    await client.connect(transport);
    try {
      return await work(client);
    } finally {
      await client.close().catch(() => {});
    }
  }

  async listTools(serverId: string) {
    const server = this.getServer(serverId);
    if (!server || !server.enabled) throw new Error('PANABOT_NOT_FOUND');
    return this.withClient(server, async (client) => {
      const { tools } = await client.listTools();
      return tools.slice(0, 100).map((t) => ({
        description: t.description ?? '',
        inputSchema: t.inputSchema ?? {},
        name: t.name,
      }));
    });
  }

  async callTool(serverId: string, toolName: string, args: Record<string, unknown>) {
    const server = this.getServer(serverId);
    if (!server || !server.enabled) throw new Error('PANABOT_NOT_FOUND');
    return this.withClient(server, async (client) => {
      const result = await client.callTool({ arguments: args, name: toolName });
      return result;
    });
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
      const tools = await this.listTools(parsed.data.serverId);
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
      if (gate) {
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
      }
      const res = await this.callTool(
        parsed.data.serverId,
        parsed.data.toolName,
        parsed.data.arguments,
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
  const skillFile = path.join(directory, 'SKILL.md');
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
