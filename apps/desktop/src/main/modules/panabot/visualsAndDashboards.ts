import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import { z } from 'zod';

import type { ComputerTool } from './device/computer';

export interface HtmlVisualRecord {
  createdAt: number;
  height?: number;
  html: string;
  id: string;
  runId: string;
  title: string;
}

export interface DashboardCardRecord {
  botId: string;
  config: Record<string, unknown>;
  id: string;
  kind: 'chart' | 'html' | 'kpi' | 'markdown' | 'table';
  order: number;
  title: string;
  updatedAt: number;
}

export interface DataTableRow {
  createdAt: number;
  data: Record<string, unknown>;
  id: string;
  tableName: string;
  updatedAt: number;
}

export interface ChatFormField {
  label: string;
  name: string;
  options?: string[];
  required?: boolean;
  type: 'checkbox' | 'date' | 'number' | 'select' | 'text' | 'textarea';
}

export interface ChatFormSpec {
  description?: string;
  fields: ChatFormField[];
  title: string;
}

export const richOutputTools: ComputerTool[] = [
  {
    function: {
      description:
        'Render an interactive, self-contained HTML widget (charts, dashboards, calculators, visual previews) inline in chat inside a sandboxed iframe.',
      name: 'render_html_visual',
      parameters: {
        additionalProperties: false,
        properties: {
          height: { maximum: 1200, minimum: 120, type: 'integer' },
          html: { type: 'string' },
          title: { type: 'string' },
        },
        required: ['html', 'title'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Pause the run to present a structured multi-field form inside chat and wait for the user’s submitted values.',
      name: 'ask_user_form',
      parameters: {
        additionalProperties: false,
        properties: {
          description: { type: 'string' },
          fields: {
            items: {
              additionalProperties: false,
              properties: {
                label: { type: 'string' },
                name: { type: 'string' },
                options: { items: { type: 'string' }, type: 'array' },
                required: { type: 'boolean' },
                type: {
                  enum: ['checkbox', 'date', 'number', 'select', 'text', 'textarea'],
                  type: 'string',
                },
              },
              required: ['label', 'name', 'type'],
              type: 'object',
            },
            type: 'array',
          },
          title: { type: 'string' },
        },
        required: ['fields', 'title'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Create or update a persistent card on the workspace Dashboard (KPI metric, chart config, table reference, markdown summary, or interactive HTML).',
      name: 'dashboard_upsert_card',
      parameters: {
        additionalProperties: false,
        properties: {
          config: { type: 'object' },
          id: { type: 'string' },
          kind: { enum: ['chart', 'html', 'kpi', 'markdown', 'table'], type: 'string' },
          order: { type: 'integer' },
          title: { type: 'string' },
        },
        required: ['config', 'kind', 'title'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'List or delete cards on the workspace Dashboard.',
      name: 'dashboard_manage',
      parameters: {
        additionalProperties: false,
        properties: {
          action: { enum: ['delete', 'list'], type: 'string' },
          id: { type: 'string' },
        },
        required: ['action'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Upsert, query, or delete rows in a persistent shared workspace Data Table (e.g. "sales", "inventory", "leads").',
      name: 'data_table_manage',
      parameters: {
        additionalProperties: false,
        properties: {
          action: { enum: ['delete', 'list_tables', 'query', 'upsert'], type: 'string' },
          data: { type: 'object' },
          filter: { type: 'string' },
          id: { type: 'string' },
          limit: { maximum: 200, minimum: 1, type: 'integer' },
          tableName: { type: 'string' },
        },
        required: ['action'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Generate an image using PanaChat’s managed image generation service (billed to the active PanaChat wallet) and attach it as a binary artifact.',
      name: 'generate_image',
      parameters: {
        additionalProperties: false,
        properties: {
          aspectRatio: { enum: ['1:1', '16:9', '4:3', '9:16'], type: 'string' },
          prompt: { type: 'string' },
        },
        required: ['prompt'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Generate a short video using PanaChat’s managed video generation service (billed to the active PanaChat wallet).',
      name: 'generate_video',
      parameters: {
        additionalProperties: false,
        properties: {
          durationSeconds: { maximum: 15, minimum: 3, type: 'integer' },
          prompt: { type: 'string' },
        },
        required: ['prompt'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const richToolNames = new Set(richOutputTools.map((t) => t.function.name));

export function isRichOutputTool(name: string): boolean {
  return richToolNames.has(name);
}

const formFieldSchema = z
  .object({
    label: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(80),
    options: z.array(z.string().max(120)).max(50).optional(),
    required: z.boolean().optional(),
    type: z.enum(['checkbox', 'date', 'number', 'select', 'text', 'textarea']),
  })
  .strict();

export const chatFormSchema = z
  .object({
    description: z.string().max(600).optional(),
    fields: z.array(formFieldSchema).min(1).max(20),
    title: z.string().trim().min(1).max(140),
  })
  .strict();

export class RichOutputStore {
  constructor(private readonly db: DatabaseSync) {}

  saveVisual(runId: string, title: string, html: string, height?: number): HtmlVisualRecord {
    const record: HtmlVisualRecord = {
      createdAt: Date.now(),
      ...(height !== undefined && { height }),
      html: html.slice(0, 120_000),
      id: randomUUID(),
      runId,
      title: title.trim().slice(0, 140),
    };
    this.db
      .prepare(
        `INSERT INTO html_visuals(id, run_id, title, html, height, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.runId,
        record.title,
        record.html,
        record.height ?? null,
        record.createdAt,
      );
    return record;
  }

  listVisuals(runId?: string): HtmlVisualRecord[] {
    const rows = (
      runId
        ? this.db
            .prepare(
              'SELECT id, run_id, title, html, height, created_at FROM html_visuals WHERE run_id = ? ORDER BY created_at',
            )
            .all(runId)
        : this.db
            .prepare(
              'SELECT id, run_id, title, html, height, created_at FROM html_visuals ORDER BY created_at DESC LIMIT 100',
            )
            .all()
    ) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      createdAt: Number(row.created_at),
      ...(row.height != null && { height: Number(row.height) }),
      html: String(row.html),
      id: String(row.id),
      runId: String(row.run_id),
      title: String(row.title),
    }));
  }

  upsertCard(
    botId: string,
    input: {
      config: Record<string, unknown>;
      id?: string;
      kind: DashboardCardRecord['kind'];
      order?: number;
      title: string;
    },
  ): DashboardCardRecord {
    const card: DashboardCardRecord = {
      botId,
      config: input.config,
      id: input.id || randomUUID(),
      kind: input.kind,
      order: input.order ?? 0,
      title: input.title.trim().slice(0, 140),
      updatedAt: Date.now(),
    };
    this.db
      .prepare(
        `INSERT INTO dashboard_cards(id, bot_id, kind, title, config, sort_order, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           kind=excluded.kind, title=excluded.title, config=excluded.config,
           sort_order=excluded.sort_order, updated_at=excluded.updated_at`,
      )
      .run(
        card.id,
        card.botId,
        card.kind,
        card.title,
        JSON.stringify(card.config),
        card.order,
        card.updatedAt,
      );
    return card;
  }

  listCards(): DashboardCardRecord[] {
    const rows = this.db
      .prepare(
        'SELECT id, bot_id, kind, title, config, sort_order, updated_at FROM dashboard_cards ORDER BY sort_order ASC, updated_at DESC',
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      botId: String(row.bot_id),
      config: JSON.parse(String(row.config)) as Record<string, unknown>,
      id: String(row.id),
      kind: String(row.kind) as DashboardCardRecord['kind'],
      order: Number(row.sort_order),
      title: String(row.title),
      updatedAt: Number(row.updated_at),
    }));
  }

  deleteCard(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM dashboard_cards WHERE id = ?').run(id).changes) > 0;
  }

  deleteVisual(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM html_visuals WHERE id = ?').run(id).changes) > 0;
  }

  upsertRow(tableName: string, data: Record<string, unknown>, id?: string): DataTableRow {
    const cleanTable = tableName
      .trim()
      .toLowerCase()
      .replaceAll(/[^a-z0-9_-]/gu, '_')
      .slice(0, 64);
    if (!cleanTable) throw new Error('PANABOT_INVALID_INPUT');
    const now = Date.now();
    const rowId = id || randomUUID();
    if (id) {
      const existing = this.db
        .prepare('SELECT table_name FROM data_table_rows WHERE id = ?')
        .get(id) as { table_name?: string } | undefined;
      if (existing && String(existing.table_name) !== cleanTable) {
        throw new Error('PANABOT_CONFLICT');
      }
    }
    this.db
      .prepare(
        `INSERT INTO data_table_rows(id, table_name, data, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at`,
      )
      .run(rowId, cleanTable, JSON.stringify(data), now, now);
    return { createdAt: now, data, id: rowId, tableName: cleanTable, updatedAt: now };
  }

  queryRows(tableName: string, filter?: string, limit = 100): DataTableRow[] {
    const cleanTable = tableName
      .trim()
      .toLowerCase()
      .replaceAll(/[^a-z0-9_-]/gu, '_')
      .slice(0, 64);
    const maxRows = Math.min(Math.max(limit, 1), 200);
    const needle = filter?.toLowerCase().trim();
    const rows = (
      needle
        ? this.db
            .prepare(
              'SELECT id, table_name, data, created_at, updated_at FROM data_table_rows WHERE table_name = ? ORDER BY updated_at DESC LIMIT 2000',
            )
            .all(cleanTable)
        : this.db
            .prepare(
              'SELECT id, table_name, data, created_at, updated_at FROM data_table_rows WHERE table_name = ? ORDER BY updated_at DESC LIMIT ?',
            )
            .all(cleanTable, maxRows)
    ) as Array<Record<string, unknown>>;
    return rows
      .map((r) => ({
        createdAt: Number(r.created_at),
        data: JSON.parse(String(r.data)) as Record<string, unknown>,
        id: String(r.id),
        tableName: String(r.table_name),
        updatedAt: Number(r.updated_at),
      }))
      .filter((r) => !needle || JSON.stringify(r.data).toLowerCase().includes(needle))
      .slice(0, maxRows);
  }

  listTables(): Array<{ count: number; tableName: string }> {
    const rows = this.db
      .prepare(
        'SELECT table_name, COUNT(*) AS cnt FROM data_table_rows GROUP BY table_name ORDER BY table_name',
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({ count: Number(r.cnt), tableName: String(r.table_name) }));
  }

  deleteRow(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM data_table_rows WHERE id = ?').run(id).changes) > 0;
  }
}

export interface MediaGenerator {
  generateImage: (
    prompt: string,
    aspectRatio: string,
    signal: AbortSignal,
  ) => Promise<{
    bytes?: Buffer;
    error?: string;
    mimeType?: string;
    status: string;
    url?: string;
  }>;
  generateVideo: (
    prompt: string,
    durationSeconds: number,
    signal: AbortSignal,
  ) => Promise<{ error?: string; status: string; taskId?: string; url?: string }>;
}

export async function executeRichOutputTool(
  store: RichOutputStore,
  name: string,
  rawArgs: string,
  context: { botId: string; runId: string },
  signal: AbortSignal,
  media?: MediaGenerator,
): Promise<{
  formPrompt?: string;
  generatedBinary?: { bytes: Buffer; name: string };
  text: string;
}> {
  signal.throwIfAborted();
  let raw: unknown;
  try {
    raw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return { text: JSON.stringify({ status: 'invalid_arguments' }) };
  }

  switch (name) {
    case 'render_html_visual': {
      const parsed = z
        .object({
          height: z.number().int().min(120).max(1200).optional(),
          html: z.string().min(1).max(120_000),
          title: z.string().trim().min(1).max(140),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      const visual = store.saveVisual(
        context.runId,
        parsed.data.title,
        parsed.data.html,
        parsed.data.height,
      );
      return { text: JSON.stringify({ id: visual.id, status: 'rendered', title: visual.title }) };
    }

    case 'ask_user_form': {
      const parsed = chatFormSchema.safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      return {
        formPrompt: 'PANABOT_FORM:' + JSON.stringify(parsed.data),
        text: JSON.stringify({ status: 'awaiting_form_submission', title: parsed.data.title }),
      };
    }

    case 'dashboard_upsert_card': {
      const parsed = z
        .object({
          config: z.record(z.string(), z.unknown()),
          id: z.string().max(100).optional(),
          kind: z.enum(['chart', 'html', 'kpi', 'markdown', 'table']),
          order: z.number().int().min(0).max(1000).optional(),
          title: z.string().trim().min(1).max(140),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      const card = store.upsertCard(context.botId, parsed.data);
      return { text: JSON.stringify({ card, status: 'saved' }) };
    }

    case 'dashboard_manage': {
      const parsed = z
        .object({
          action: z.enum(['delete', 'list']),
          id: z.string().max(100).optional(),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      if (parsed.data.action === 'list')
        return { text: JSON.stringify({ cards: store.listCards() }) };
      if (!parsed.data.id) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      return { text: JSON.stringify({ deleted: store.deleteCard(parsed.data.id) }) };
    }

    case 'data_table_manage': {
      const parsed = z
        .object({
          action: z.enum(['delete', 'list_tables', 'query', 'upsert']),
          data: z.record(z.string(), z.unknown()).optional(),
          filter: z.string().max(200).optional(),
          id: z.string().max(100).optional(),
          limit: z.number().int().min(1).max(200).optional(),
          tableName: z.string().max(64).optional(),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      if (parsed.data.action === 'list_tables') {
        return { text: JSON.stringify({ tables: store.listTables() }) };
      }
      if (parsed.data.action === 'delete') {
        if (!parsed.data.id) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
        return { text: JSON.stringify({ deleted: store.deleteRow(parsed.data.id) }) };
      }
      if (!parsed.data.tableName) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      if (parsed.data.action === 'upsert') {
        if (!parsed.data.data) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
        const row = store.upsertRow(parsed.data.tableName, parsed.data.data, parsed.data.id);
        return { text: JSON.stringify({ row, status: 'upserted' }) };
      }
      return {
        text: JSON.stringify({
          rows: store.queryRows(
            parsed.data.tableName,
            parsed.data.filter,
            parsed.data.limit ?? 100,
          ),
        }),
      };
    }

    case 'generate_image': {
      const parsed = z
        .object({
          aspectRatio: z.enum(['1:1', '16:9', '4:3', '9:16']).optional(),
          prompt: z.string().trim().min(1).max(2000),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      if (!media) return { text: JSON.stringify({ status: 'unavailable' }) };
      const res = await media.generateImage(
        parsed.data.prompt,
        parsed.data.aspectRatio ?? '1:1',
        signal,
      );
      const ext =
        res.mimeType === 'image/jpeg' ? 'jpg' : res.mimeType === 'image/webp' ? 'webp' : 'png';
      return {
        ...(res.bytes && {
          generatedBinary: {
            bytes: res.bytes,
            name: `generated-${context.runId.slice(0, 8)}-${Date.now()}.${ext}`,
          },
        }),
        text: JSON.stringify({
          ...(res.error && { error: res.error }),
          status: res.status,
          ...(res.url && { url: res.url }),
        }),
      };
    }

    case 'generate_video': {
      const parsed = z
        .object({
          durationSeconds: z.number().int().min(3).max(15).optional(),
          prompt: z.string().trim().min(1).max(2000),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return { text: JSON.stringify({ status: 'invalid_arguments' }) };
      if (!media) return { text: JSON.stringify({ status: 'unavailable' }) };
      const res = await media.generateVideo(
        parsed.data.prompt,
        parsed.data.durationSeconds ?? 5,
        signal,
      );
      return { text: JSON.stringify(res) };
    }

    default: {
      return { text: JSON.stringify({ status: 'unknown_tool' }) };
    }
  }
}
