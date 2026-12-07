import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import { z } from 'zod';

import type { ComputerTool } from '../device/computer';

export type EventProvider = 'discord' | 'github' | 'slack' | 'telegram' | 'webhook';

export interface EventWaitRecord {
  botId: string;
  createdAt: number;
  eventFilter: Record<string, string>;
  id: string;
  payload: string | null;
  provider: EventProvider;
  resolvedAt: number | null;
  runId: string | null;
  status: 'closed' | 'resolved' | 'waiting';
}

export const eventWaitTools: ComputerTool[] = [
  {
    function: {
      description:
        'Register a durable event listener so this agent resumes automatically when a matching GitHub, Slack, Discord, Telegram, or Webhook event arrives.',
      name: 'await_event',
      parameters: {
        additionalProperties: false,
        properties: {
          filter: {
            additionalProperties: { type: 'string' },
            description: 'Key-value substring filters matched against incoming event payload.',
            type: 'object',
          },
          provider: { enum: ['discord', 'github', 'slack', 'telegram', 'webhook'], type: 'string' },
        },
        required: ['provider'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'List active event waits registered by this agent.',
      name: 'list_event_waits',
      parameters: { additionalProperties: false, properties: {}, type: 'object' },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Cancel/close an active event wait by id.',
      name: 'close_event_wait',
      parameters: {
        additionalProperties: false,
        properties: { id: { type: 'string' } },
        required: ['id'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const waitToolNames = new Set(eventWaitTools.map((t) => t.function.name));

export function isEventWaitTool(name: string): boolean {
  return waitToolNames.has(name);
}

export class EventWaitStore {
  constructor(private readonly db: DatabaseSync) {}

  register(
    botId: string,
    provider: EventProvider,
    eventFilter: Record<string, string>,
    runId?: string,
  ): EventWaitRecord {
    const record: EventWaitRecord = {
      botId,
      createdAt: Date.now(),
      eventFilter,
      id: randomUUID(),
      payload: null,
      provider,
      resolvedAt: null,
      runId: runId ?? null,
      status: 'waiting',
    };
    this.db
      .prepare(
        `INSERT INTO event_waits(id, bot_id, run_id, provider, event_filter, status, payload, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.botId,
        record.runId,
        record.provider,
        JSON.stringify(record.eventFilter),
        record.status,
        record.payload,
        record.createdAt,
        record.resolvedAt,
      );
    return record;
  }

  listWaiting(provider?: EventProvider): EventWaitRecord[] {
    const rows = (
      provider
        ? this.db
            .prepare(
              `SELECT * FROM event_waits WHERE status = 'waiting' AND provider = ? ORDER BY created_at ASC`,
            )
            .all(provider)
        : this.db
            .prepare(`SELECT * FROM event_waits WHERE status = 'waiting' ORDER BY created_at ASC`)
            .all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRow(r));
  }

  matchAndResolve(provider: EventProvider, payloadText: string): EventWaitRecord[] {
    const lower = payloadText.toLowerCase();
    const matched: EventWaitRecord[] = [];
    const now = Date.now();
    for (const wait of this.listWaiting(provider)) {
      const ok = Object.values(wait.eventFilter).every((needle) =>
        lower.includes(needle.toLowerCase()),
      );
      if (!ok) continue;
      this.db
        .prepare(
          `UPDATE event_waits SET status = 'resolved', payload = ?, resolved_at = ? WHERE id = ?`,
        )
        .run(payloadText.slice(0, 12_000), now, wait.id);
      matched.push({
        ...wait,
        payload: payloadText.slice(0, 12_000),
        resolvedAt: now,
        status: 'resolved',
      });
    }
    return matched;
  }

  closeWait(id: string): boolean {
    return (
      Number(
        this.db
          .prepare(
            `UPDATE event_waits SET status = 'closed', resolved_at = ? WHERE id = ? AND status = 'waiting'`,
          )
          .run(Date.now(), id).changes,
      ) > 0
    );
  }

  executeTool(name: string, rawArgs: string, context: { botId: string; runId: string }): string {
    let raw: unknown;
    try {
      raw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    } catch {
      return JSON.stringify({ status: 'invalid_arguments' });
    }
    if (name === 'await_event') {
      const parsed = z
        .object({
          filter: z.record(z.string(), z.string()).optional(),
          provider: z.enum(['discord', 'github', 'slack', 'telegram', 'webhook']),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const wait = this.register(
        context.botId,
        parsed.data.provider,
        parsed.data.filter ?? {},
        context.runId,
      );
      return JSON.stringify({ status: 'waiting', wait });
    }
    if (name === 'list_event_waits') {
      return JSON.stringify({
        waits: this.listWaiting().filter((w) => w.botId === context.botId),
      });
    }
    if (name === 'close_event_wait') {
      const parsed = z.object({ id: z.string().uuid() }).strict().safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      return JSON.stringify({ closed: this.closeWait(parsed.data.id) });
    }
    return JSON.stringify({ status: 'unknown_tool' });
  }

  private mapRow(row: Record<string, unknown>): EventWaitRecord {
    return {
      botId: String(row.bot_id),
      createdAt: Number(row.created_at),
      eventFilter: JSON.parse(String(row.event_filter)) as Record<string, string>,
      id: String(row.id),
      payload: row.payload == null ? null : String(row.payload),
      provider: String(row.provider) as EventProvider,
      resolvedAt: row.resolved_at == null ? null : Number(row.resolved_at),
      runId: row.run_id == null ? null : String(row.run_id),
      status: String(row.status) as EventWaitRecord['status'],
    };
  }
}

export async function deliverChannelReply(
  input:
    | { channel: string; provider: 'slack'; text: string; threadTs?: string; token: string }
    | {
        chatId: string;
        provider: 'telegram';
        replyToMessageId?: string;
        text: string;
        token: string;
      }
    | { channelId: string; provider: 'discord'; text: string; token: string }
    | { issueNumber: number; provider: 'github'; repo: string; text: string; token: string },
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<{ ok: boolean; status: number }> {
  if (input.provider === 'slack') {
    const res = await fetcher('https://slack.com/api/chat.postMessage', {
      body: JSON.stringify({
        channel: input.channel,
        text: input.text.slice(0, 4000),
        ...(input.threadTs && { thread_ts: input.threadTs }),
      }),
      headers: { 'Authorization': `Bearer ${input.token}`, 'Content-Type': 'application/json' },
      method: 'POST',
      signal,
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean };
    return { ok: res.ok && body.ok === true, status: res.status };
  }

  if (input.provider === 'telegram') {
    const res = await fetcher(
      `https://api.telegram.org/bot${encodeURIComponent(input.token)}/sendMessage`,
      {
        body: JSON.stringify({
          chat_id: input.chatId,
          ...(input.replyToMessageId && { reply_to_message_id: Number(input.replyToMessageId) }),
          text: input.text.slice(0, 4000),
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
        signal,
      },
    );
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean };
    return { ok: res.ok && body.ok === true, status: res.status };
  }

  if (input.provider === 'discord') {
    const res = await fetcher(
      `https://discord.com/api/v10/channels/${encodeURIComponent(input.channelId)}/messages`,
      {
        body: JSON.stringify({ content: input.text.slice(0, 2000) }),
        headers: { 'Authorization': `Bot ${input.token}`, 'Content-Type': 'application/json' },
        method: 'POST',
        signal,
      },
    );
    return { ok: res.ok, status: res.status };
  }

  const [owner, repoName] = input.repo.split('/');
  if (!owner || !repoName || input.repo.split('/').length !== 2) {
    throw new Error('PANABOT_INVALID_INPUT');
  }
  const issueNum = Math.trunc(input.issueNumber);
  if (!Number.isInteger(issueNum) || issueNum <= 0) {
    throw new Error('PANABOT_INVALID_INPUT');
  }
  const res = await fetcher(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/issues/${issueNum}/comments`,
    {
      body: JSON.stringify({ body: input.text.slice(0, 12_000) }),
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${input.token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'PanaChat-Desktop',
      },
      method: 'POST',
      signal,
    },
  );
  return { ok: res.ok, status: res.status };
}
