import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import { z } from 'zod';

import type { ComputerTool } from './device/computer';

export type MemoryScopeKind = 'agent' | 'channel' | 'group';

export interface ScopedMemoryEntry {
  content: string;
  createdAt: number;
  id: string;
  scopeId: string;
  scopeKind: MemoryScopeKind;
  tags: string[];
  updatedAt: number;
}

export interface RunAnnotation {
  pinned: boolean;
  reactions: string[];
  runId: string;
  updatedAt: number;
}

export interface ContextWindowMeter {
  estimatedTokens: number;
  percentUsed: number;
  windowTokens: number;
}

export function estimateContextUsage(
  texts: readonly string[],
  windowTokens = 128_000,
): ContextWindowMeter {
  let chars = 0;
  for (const t of texts) chars += t.length;
  // Conservative cross-language approximation (Persian/Unicode + English mix ~3 chars/token).
  const estimatedTokens = Math.ceil(chars / 3);
  const safeWindow = Math.max(1024, windowTokens);
  return {
    estimatedTokens,
    percentUsed: Math.min(100, Math.round((estimatedTokens / safeWindow) * 100)),
    windowTokens: safeWindow,
  };
}

export const memoryAndHistoryTools: ComputerTool[] = [
  {
    function: {
      description:
        'Save a durable memory note into the unified PanaChat & PanaBot shared memory (or workspace memory in organization mode) so future sessions across PanaChat and PanaBot remember user preferences, decisions, or facts.',
      name: 'memory_save',
      parameters: {
        additionalProperties: false,
        properties: {
          content: { type: 'string' },
          kind: { enum: ['context', 'preference'], type: 'string' },
          scope: { enum: ['agent', 'channel', 'group'], type: 'string' },
          tags: { items: { type: 'string' }, type: 'array' },
        },
        required: ['content'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Search or list saved memories across the unified PanaChat & PanaBot shared memory and local workspace notes.',
      name: 'memory_search',
      parameters: {
        additionalProperties: false,
        properties: {
          query: { type: 'string' },
          scope: { enum: ['agent', 'channel', 'group'], type: 'string' },
        },
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Delete a saved memory note by id (pass layer when deleting a shared PanaChat memory).',
      name: 'memory_delete',
      parameters: {
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          layer: {
            enum: ['activity', 'context', 'experience', 'identity', 'preference'],
            type: 'string',
          },
        },
        required: ['id'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Search past conversation runs, answers, and prompts across this workspace.',
      name: 'history_search',
      parameters: {
        additionalProperties: false,
        properties: {
          botId: { type: 'string' },
          limit: { maximum: 30, minimum: 1, type: 'integer' },
          query: { type: 'string' },
        },
        required: ['query'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const memoryToolNames = new Set(memoryAndHistoryTools.map((t) => t.function.name));

export function isMemoryOrHistoryTool(name: string): boolean {
  return memoryToolNames.has(name);
}

export class ScopedMemoryStore {
  constructor(private readonly db: DatabaseSync) {}

  save(
    scopeKind: MemoryScopeKind,
    scopeId: string,
    content: string,
    tags: string[] = [],
  ): ScopedMemoryEntry {
    const now = Date.now();
    const entry: ScopedMemoryEntry = {
      content: content.trim().slice(0, 4000),
      createdAt: now,
      id: randomUUID(),
      scopeId,
      scopeKind,
      tags: tags
        .slice(0, 12)
        .map((t) => t.trim().slice(0, 64))
        .filter(Boolean),
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO scoped_memories(id, scope_kind, scope_id, content, tags, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.scopeKind,
        entry.scopeId,
        entry.content,
        JSON.stringify(entry.tags),
        entry.createdAt,
        entry.updatedAt,
      );
    return entry;
  }

  list(scopeKind: MemoryScopeKind, scopeId: string, query?: string): ScopedMemoryEntry[] {
    const terms = (query ?? '').toLowerCase().trim().split(/\s+/u).filter(Boolean);
    const rows = this.db
      .prepare(
        `SELECT id, scope_kind, scope_id, content, tags, created_at, updated_at
         FROM scoped_memories WHERE scope_kind = ? AND scope_id = ?
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(scopeKind, scopeId, terms.length ? 2000 : 100) as Array<Record<string, unknown>>;
    return rows
      .map((row) => ({
        content: String(row.content),
        createdAt: Number(row.created_at),
        id: String(row.id),
        scopeId: String(row.scope_id),
        scopeKind: String(row.scope_kind) as MemoryScopeKind,
        tags: JSON.parse(String(row.tags)) as string[],
        updatedAt: Number(row.updated_at),
      }))
      .filter((entry) => {
        if (!terms.length) return true;
        const haystack = `${entry.content} ${entry.tags.join(' ')}`.toLowerCase();
        return terms.every((term) => haystack.includes(term));
      })
      .slice(0, 100);
  }

  listAll(limit = 200): ScopedMemoryEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, scope_kind, scope_id, content, tags, created_at, updated_at
         FROM scoped_memories ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(Math.min(limit, 500)) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      content: String(row.content),
      createdAt: Number(row.created_at),
      id: String(row.id),
      scopeId: String(row.scope_id),
      scopeKind: String(row.scope_kind) as MemoryScopeKind,
      tags: JSON.parse(String(row.tags)) as string[],
      updatedAt: Number(row.updated_at),
    }));
  }

  delete(
    id: string,
    allowedScopes?: Array<{ scopeId: string; scopeKind: MemoryScopeKind }>,
  ): boolean {
    if (allowedScopes?.length) {
      const existing = this.db
        .prepare('SELECT scope_kind, scope_id FROM scoped_memories WHERE id = ?')
        .get(id) as { scope_id?: string; scope_kind?: string } | undefined;
      if (!existing) return false;
      const permitted = allowedScopes.some(
        (s) => s.scopeKind === existing.scope_kind && s.scopeId === existing.scope_id,
      );
      if (!permitted) return false;
    }
    const res = this.db.prepare('DELETE FROM scoped_memories WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  searchHistory(query: string, botId?: string, limit = 15) {
    const terms = query.toLowerCase().trim().split(/\s+/u).filter(Boolean);
    if (!terms.length) return [];
    const rows = (
      botId
        ? this.db
            .prepare(
              `SELECT id, created_at, status, data FROM runs
               WHERE json_extract(data, '$.botId') = ?
               ORDER BY created_at DESC LIMIT 400`,
            )
            .all(botId)
        : this.db
            .prepare(
              'SELECT id, created_at, status, data FROM runs ORDER BY created_at DESC LIMIT 400',
            )
            .all()
    ) as Array<Record<string, unknown>>;

    const hits: Array<{
      botId: string;
      createdAt: number;
      prompt: string;
      resultExcerpt: string;
      runId: string;
      status: string;
    }> = [];
    for (const row of rows) {
      const data = JSON.parse(String(row.data)) as {
        botId: string;
        prompt: string;
        result: string;
      };
      const combined = `${data.prompt}\n${data.result}`.toLowerCase();
      if (!terms.every((t) => combined.includes(t))) continue;
      hits.push({
        botId: data.botId,
        createdAt: Number(row.created_at),
        prompt: data.prompt.slice(0, 400),
        resultExcerpt: data.result.slice(0, 600),
        runId: String(row.id),
        status: String(row.status),
      });
      if (hits.length >= Math.min(limit, 30)) break;
    }
    return hits;
  }

  togglePin(runId: string, pinned: boolean): RunAnnotation {
    const existing = this.getAnnotation(runId);
    const next: RunAnnotation = {
      pinned,
      reactions: existing?.reactions ?? [],
      runId,
      updatedAt: Date.now(),
    };
    this.saveAnnotation(next);
    return next;
  }

  toggleReaction(runId: string, emoji: string): RunAnnotation {
    const clean = emoji.trim().slice(0, 16);
    const existing = this.getAnnotation(runId);
    const set = new Set(existing?.reactions ?? []);
    if (set.has(clean)) set.delete(clean);
    else if (set.size < 16) set.add(clean);
    const next: RunAnnotation = {
      pinned: existing?.pinned ?? false,
      reactions: [...set],
      runId,
      updatedAt: Date.now(),
    };
    this.saveAnnotation(next);
    return next;
  }

  getAnnotation(runId: string): RunAnnotation | null {
    const row = this.db
      .prepare('SELECT run_id, pinned, reactions, updated_at FROM run_annotations WHERE run_id = ?')
      .get(runId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      pinned: Number(row.pinned) === 1,
      reactions: JSON.parse(String(row.reactions)) as string[],
      runId: String(row.run_id),
      updatedAt: Number(row.updated_at),
    };
  }

  listPinned(): RunAnnotation[] {
    const rows = this.db
      .prepare(
        'SELECT run_id, pinned, reactions, updated_at FROM run_annotations WHERE pinned = 1 ORDER BY updated_at DESC',
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      pinned: true,
      reactions: JSON.parse(String(row.reactions)) as string[],
      runId: String(row.run_id),
      updatedAt: Number(row.updated_at),
    }));
  }

  private saveAnnotation(annotation: RunAnnotation) {
    this.db
      .prepare(
        `INSERT INTO run_annotations(run_id, pinned, reactions, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(run_id) DO UPDATE SET pinned=excluded.pinned, reactions=excluded.reactions, updated_at=excluded.updated_at`,
      )
      .run(
        annotation.runId,
        annotation.pinned ? 1 : 0,
        JSON.stringify(annotation.reactions),
        annotation.updatedAt,
      );
  }
}

export function executeMemoryOrHistoryTool(
  store: ScopedMemoryStore,
  name: string,
  rawArgs: string,
  context: { botId: string; groupId?: string | null; threadId?: string },
): string {
  let raw: unknown;
  try {
    raw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return JSON.stringify({ status: 'invalid_arguments' });
  }

  if (name === 'memory_save') {
    const parsed = z
      .object({
        content: z.string().trim().min(1).max(4000),
        kind: z.enum(['context', 'preference']).optional(),
        scope: z.enum(['agent', 'channel', 'group']).optional(),
        tags: z.array(z.string().max(64)).max(12).optional(),
      })
      .strict()
      .safeParse(raw);
    if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
    const scopeKind: MemoryScopeKind = parsed.data.scope ?? (context.groupId ? 'group' : 'agent');
    const scopeId =
      scopeKind === 'group' && context.groupId
        ? context.groupId
        : scopeKind === 'channel' && context.threadId
          ? context.threadId
          : context.botId;
    const saved = store.save(scopeKind, scopeId, parsed.data.content, parsed.data.tags ?? []);
    return JSON.stringify({ entry: saved, status: 'saved' });
  }

  if (name === 'memory_search') {
    const parsed = z
      .object({
        query: z.string().max(400).optional(),
        scope: z.enum(['agent', 'channel', 'group']).optional(),
      })
      .strict()
      .safeParse(raw);
    if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
    const scopeKind: MemoryScopeKind = parsed.data.scope ?? (context.groupId ? 'group' : 'agent');
    const scopeId =
      scopeKind === 'group' && context.groupId
        ? context.groupId
        : scopeKind === 'channel' && context.threadId
          ? context.threadId
          : context.botId;
    return JSON.stringify({ memories: store.list(scopeKind, scopeId, parsed.data.query) });
  }

  if (name === 'memory_delete') {
    const parsed = z
      .object({
        id: z.string().uuid(),
        layer: z.enum(['activity', 'context', 'experience', 'identity', 'preference']).optional(),
      })
      .strict()
      .safeParse(raw);
    if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
    const allowedScopes: Array<{ scopeId: string; scopeKind: MemoryScopeKind }> = [
      { scopeId: context.botId, scopeKind: 'agent' },
      ...(context.groupId ? [{ scopeId: context.groupId, scopeKind: 'group' as const }] : []),
      ...(context.threadId ? [{ scopeId: context.threadId, scopeKind: 'channel' as const }] : []),
    ];
    return JSON.stringify({ deleted: store.delete(parsed.data.id, allowedScopes) });
  }

  if (name === 'history_search') {
    const parsed = z
      .object({
        botId: z.string().max(100).optional(),
        limit: z.number().int().min(1).max(30).optional(),
        query: z.string().trim().min(1).max(400),
      })
      .strict()
      .safeParse(raw);
    if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
    return JSON.stringify({
      results: store.searchHistory(parsed.data.query, parsed.data.botId, parsed.data.limit ?? 15),
    });
  }

  return JSON.stringify({ status: 'unknown_tool' });
}
