import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import { z } from 'zod';

import type { ComputerTool } from './device/computer';

export interface ChannelMessage {
  artifactIds: string[];
  content: string;
  createdAt: number;
  groupId: string;
  id: string;
  senderId: string;
  senderKind: 'agent' | 'user';
  senderName: string;
}

export type AgentTaskStatus = 'cancelled' | 'completed' | 'failed' | 'in_progress' | 'open';

export interface AgentTaskRecord {
  artifactIds: string[];
  createdAt: number;
  createdByBotId: string;
  description: string;
  groupId: string | null;
  id: string;
  ownerBotId: string;
  result: string;
  status: AgentTaskStatus;
  title: string;
  updatedAt: number;
}

export const collaborationTools: ComputerTool[] = [
  {
    function: {
      description:
        'Delegate a subtask to another agent with an explicit owner and optional artifact/file handoff IDs. The target agent is queued immediately.',
      name: 'delegate_task',
      parameters: {
        additionalProperties: false,
        properties: {
          artifactIds: { items: { type: 'string' }, type: 'array' },
          description: { type: 'string' },
          ownerBotId: { type: 'string' },
          title: { type: 'string' },
        },
        required: ['description', 'ownerBotId', 'title'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Reassign ownership of an existing team task to another agent mid-execution, optionally passing new artifact IDs or handoff notes.',
      name: 'reassign_task_owner',
      parameters: {
        additionalProperties: false,
        properties: {
          artifactIds: { items: { type: 'string' }, type: 'array' },
          note: { type: 'string' },
          ownerBotId: { type: 'string' },
          taskId: { type: 'string' },
        },
        required: ['ownerBotId', 'taskId'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Post a message (and optional artifact IDs) into the shared group channel or directly to another agent so teammates share history and results.',
      name: 'message_agent',
      parameters: {
        additionalProperties: false,
        properties: {
          artifactIds: { items: { type: 'string' }, type: 'array' },
          content: { type: 'string' },
          groupId: { type: 'string' },
          targetBotId: { type: 'string' },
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
        'Update the status and result of a team task you own, or list active team tasks.',
      name: 'team_tasks_manage',
      parameters: {
        additionalProperties: false,
        properties: {
          action: { enum: ['list', 'update'], type: 'string' },
          artifactIds: { items: { type: 'string' }, type: 'array' },
          groupId: { type: 'string' },
          result: { type: 'string' },
          status: {
            enum: ['cancelled', 'completed', 'failed', 'in_progress', 'open'],
            type: 'string',
          },
          taskId: { type: 'string' },
        },
        required: ['action'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const collabToolNames = new Set(collaborationTools.map((t) => t.function.name));

export function isCollaborationTool(name: string): boolean {
  return collabToolNames.has(name);
}

export class CollaborationStore {
  constructor(private readonly db: DatabaseSync) {}

  postChannelMessage(input: {
    artifactIds?: string[];
    content: string;
    groupId: string;
    senderId: string;
    senderKind: 'agent' | 'user';
    senderName: string;
  }): ChannelMessage {
    const record: ChannelMessage = {
      artifactIds: (input.artifactIds ?? []).slice(0, 16),
      content: input.content.trim().slice(0, 12_000),
      createdAt: Date.now(),
      groupId: input.groupId,
      id: randomUUID(),
      senderId: input.senderId,
      senderKind: input.senderKind,
      senderName: input.senderName.slice(0, 100),
    };
    this.db
      .prepare(
        `INSERT INTO channel_messages(id, group_id, sender_kind, sender_id, sender_name, content, artifact_ids, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.groupId,
        record.senderKind,
        record.senderId,
        record.senderName,
        record.content,
        JSON.stringify(record.artifactIds),
        record.createdAt,
      );
    return record;
  }

  listChannelMessages(groupId: string, limit = 40): ChannelMessage[] {
    const rows = this.db
      .prepare(
        `SELECT id, group_id, sender_kind, sender_id, sender_name, content, artifact_ids, created_at
         FROM channel_messages WHERE group_id = ? ORDER BY created_at DESC LIMIT ?`,
      )
      .all(groupId, Math.min(limit, 100)) as Array<Record<string, unknown>>;
    return rows
      .map((r) => ({
        artifactIds: JSON.parse(String(r.artifact_ids)) as string[],
        content: String(r.content),
        createdAt: Number(r.created_at),
        groupId: String(r.group_id),
        id: String(r.id),
        senderId: String(r.sender_id),
        senderKind: String(r.sender_kind) as 'agent' | 'user',
        senderName: String(r.sender_name),
      }))
      .reverse();
  }

  listRecentAllGroups(limit = 120): ChannelMessage[] {
    const rows = this.db
      .prepare(
        `SELECT id, group_id, sender_kind, sender_id, sender_name, content, artifact_ids, created_at
         FROM channel_messages ORDER BY created_at DESC LIMIT ?`,
      )
      .all(Math.min(limit, 300)) as Array<Record<string, unknown>>;
    return rows
      .map((r) => ({
        artifactIds: JSON.parse(String(r.artifact_ids)) as string[],
        content: String(r.content),
        createdAt: Number(r.created_at),
        groupId: String(r.group_id),
        id: String(r.id),
        senderId: String(r.sender_id),
        senderKind: String(r.sender_kind) as 'agent' | 'user',
        senderName: String(r.sender_name),
      }))
      .reverse();
  }

  createTask(input: {
    artifactIds?: string[];
    createdByBotId: string;
    description: string;
    groupId?: string | null;
    ownerBotId: string;
    title: string;
  }): AgentTaskRecord {
    const now = Date.now();
    const task: AgentTaskRecord = {
      artifactIds: (input.artifactIds ?? []).slice(0, 16),
      createdAt: now,
      createdByBotId: input.createdByBotId,
      description: input.description.slice(0, 8000),
      groupId: input.groupId ?? null,
      id: randomUUID(),
      ownerBotId: input.ownerBotId,
      result: '',
      status: 'open',
      title: input.title.trim().slice(0, 200),
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO agent_tasks(id, group_id, owner_bot_id, created_by_bot_id, title, description, status, result, artifact_ids, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        task.id,
        task.groupId,
        task.ownerBotId,
        task.createdByBotId,
        task.title,
        task.description,
        task.status,
        task.result,
        JSON.stringify(task.artifactIds),
        task.createdAt,
        task.updatedAt,
      );
    return task;
  }

  reassignTask(taskId: string, ownerBotId: string, artifactIds?: string[]): AgentTaskRecord | null {
    const current = this.getTask(taskId);
    if (!current) return null;
    const mergedArtifacts = [...new Set([...current.artifactIds, ...(artifactIds ?? [])])].slice(
      0,
      16,
    );
    const updatedAt = Date.now();
    this.db
      .prepare(
        'UPDATE agent_tasks SET owner_bot_id = ?, artifact_ids = ?, updated_at = ? WHERE id = ?',
      )
      .run(ownerBotId, JSON.stringify(mergedArtifacts), updatedAt, taskId);
    return { ...current, artifactIds: mergedArtifacts, ownerBotId, updatedAt };
  }

  updateTask(
    taskId: string,
    patch: { artifactIds?: string[]; result?: string; status?: AgentTaskStatus },
  ): AgentTaskRecord | null {
    const current = this.getTask(taskId);
    if (!current) return null;
    const mergedArtifacts = [
      ...new Set([...current.artifactIds, ...(patch.artifactIds ?? [])]),
    ].slice(0, 16);
    const nextStatus = patch.status ?? current.status;
    const nextResult = patch.result !== undefined ? patch.result.slice(0, 12_000) : current.result;
    const updatedAt = Date.now();
    this.db
      .prepare(
        'UPDATE agent_tasks SET status = ?, result = ?, artifact_ids = ?, updated_at = ? WHERE id = ?',
      )
      .run(nextStatus, nextResult, JSON.stringify(mergedArtifacts), updatedAt, taskId);
    return {
      ...current,
      artifactIds: mergedArtifacts,
      result: nextResult,
      status: nextStatus,
      updatedAt,
    };
  }

  getTask(taskId: string): AgentTaskRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, group_id, owner_bot_id, created_by_bot_id, title, description, status, result, artifact_ids, created_at, updated_at
         FROM agent_tasks WHERE id = ?`,
      )
      .get(taskId) as Record<string, unknown> | undefined;
    return row ? this.mapTask(row) : null;
  }

  listTasks(groupId?: string | null): AgentTaskRecord[] {
    const rows = (
      groupId
        ? this.db
            .prepare(
              `SELECT id, group_id, owner_bot_id, created_by_bot_id, title, description, status, result, artifact_ids, created_at, updated_at
               FROM agent_tasks WHERE group_id = ? ORDER BY updated_at DESC LIMIT 100`,
            )
            .all(groupId)
        : this.db
            .prepare(
              `SELECT id, group_id, owner_bot_id, created_by_bot_id, title, description, status, result, artifact_ids, created_at, updated_at
               FROM agent_tasks ORDER BY updated_at DESC LIMIT 100`,
            )
            .all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTask(r));
  }

  private mapTask(row: Record<string, unknown>): AgentTaskRecord {
    return {
      artifactIds: JSON.parse(String(row.artifact_ids)) as string[],
      createdAt: Number(row.created_at),
      createdByBotId: String(row.created_by_bot_id),
      description: String(row.description),
      groupId: row.group_id == null ? null : String(row.group_id),
      id: String(row.id),
      ownerBotId: String(row.owner_bot_id),
      result: String(row.result),
      status: String(row.status) as AgentTaskStatus,
      title: String(row.title),
      updatedAt: Number(row.updated_at),
    };
  }
}

export interface CollaborationDispatch {
  enqueueAgentWork: (input: {
    attachmentIds?: string[];
    botId: string;
    groupId?: string | null;
    prompt: string;
  }) => string;
  getBotName: (botId: string) => string | undefined;
}

export function executeCollaborationTool(
  store: CollaborationStore,
  dispatch: CollaborationDispatch,
  name: string,
  rawArgs: string,
  context: { botId: string; botName: string; groupId?: string | null },
): string {
  let raw: unknown;
  try {
    raw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return JSON.stringify({ status: 'invalid_arguments' });
  }

  switch (name) {
    case 'delegate_task': {
      const parsed = z
        .object({
          artifactIds: z.array(z.string().uuid()).max(16).optional(),
          description: z.string().trim().min(1).max(8000),
          ownerBotId: z.string().uuid(),
          title: z.string().trim().min(1).max(200),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const targetName = dispatch.getBotName(parsed.data.ownerBotId);
      if (!targetName)
        return JSON.stringify({ error: 'Target agent not found', status: 'not_found' });
      const task = store.createTask({
        artifactIds: parsed.data.artifactIds,
        createdByBotId: context.botId,
        description: parsed.data.description,
        groupId: context.groupId,
        ownerBotId: parsed.data.ownerBotId,
        title: parsed.data.title,
      });
      const handoffNote = parsed.data.artifactIds?.length
        ? `\nHanded-off artifact IDs: ${parsed.data.artifactIds.join(', ')}`
        : '';
      const runId = dispatch.enqueueAgentWork({
        botId: parsed.data.ownerBotId,
        groupId: context.groupId,
        prompt: `[Delegated Task ${task.id} from ${context.botName}]\nTitle: ${task.title}\n\n${task.description}${handoffNote}`,
      });
      if (context.groupId) {
        store.postChannelMessage({
          artifactIds: parsed.data.artifactIds,
          content: `Delegated task "${task.title}" to ${targetName}.`,
          groupId: context.groupId,
          senderId: context.botId,
          senderKind: 'agent',
          senderName: context.botName,
        });
      }
      return JSON.stringify({ owner: targetName, runId, status: 'delegated', task });
    }

    case 'reassign_task_owner': {
      const parsed = z
        .object({
          artifactIds: z.array(z.string().uuid()).max(16).optional(),
          note: z.string().max(2000).optional(),
          ownerBotId: z.string().uuid(),
          taskId: z.string().uuid(),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const targetName = dispatch.getBotName(parsed.data.ownerBotId);
      if (!targetName) return JSON.stringify({ status: 'not_found' });
      const updated = store.reassignTask(
        parsed.data.taskId,
        parsed.data.ownerBotId,
        parsed.data.artifactIds,
      );
      if (!updated) return JSON.stringify({ status: 'not_found' });
      const runId = dispatch.enqueueAgentWork({
        botId: parsed.data.ownerBotId,
        groupId: updated.groupId,
        prompt: `[Reassigned Task ${updated.id} from ${context.botName}]\nTitle: ${updated.title}\n${parsed.data.note ? `Handoff note: ${parsed.data.note}\n\n` : ''}${updated.description}`,
      });
      return JSON.stringify({ owner: targetName, runId, status: 'reassigned', task: updated });
    }

    case 'message_agent': {
      const parsed = z
        .object({
          artifactIds: z.array(z.string().uuid()).max(16).optional(),
          content: z.string().trim().min(1).max(8000),
          groupId: z.string().uuid().optional(),
          targetBotId: z.string().uuid().optional(),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const groupId = parsed.data.groupId ?? context.groupId ?? undefined;
      let posted: ChannelMessage | undefined;
      if (groupId) {
        posted = store.postChannelMessage({
          artifactIds: parsed.data.artifactIds,
          content: parsed.data.content,
          groupId,
          senderId: context.botId,
          senderKind: 'agent',
          senderName: context.botName,
        });
      }
      let runId: string | undefined;
      if (parsed.data.targetBotId) {
        if (!dispatch.getBotName(parsed.data.targetBotId)) {
          return JSON.stringify({ status: 'not_found' });
        }
        runId = dispatch.enqueueAgentWork({
          botId: parsed.data.targetBotId,
          groupId,
          prompt: `[Direct message from ${context.botName}]\n${parsed.data.content}`,
        });
      }
      return JSON.stringify({ message: posted, runId, status: 'sent' });
    }

    case 'team_tasks_manage': {
      const parsed = z
        .object({
          action: z.enum(['list', 'update']),
          artifactIds: z.array(z.string().uuid()).max(16).optional(),
          groupId: z.string().uuid().optional(),
          result: z.string().max(12_000).optional(),
          status: z.enum(['cancelled', 'completed', 'failed', 'in_progress', 'open']).optional(),
          taskId: z.string().uuid().optional(),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      if (parsed.data.action === 'list') {
        return JSON.stringify({
          tasks: store.listTasks(parsed.data.groupId ?? context.groupId),
        });
      }
      if (!parsed.data.taskId) return JSON.stringify({ status: 'invalid_arguments' });
      const updated = store.updateTask(parsed.data.taskId, {
        artifactIds: parsed.data.artifactIds,
        result: parsed.data.result,
        status: parsed.data.status,
      });
      return JSON.stringify(
        updated ? { status: 'updated', task: updated } : { status: 'not_found' },
      );
    }

    default: {
      return JSON.stringify({ status: 'unknown_tool' });
    }
  }
}
