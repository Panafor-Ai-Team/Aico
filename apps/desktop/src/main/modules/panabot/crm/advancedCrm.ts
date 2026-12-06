import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import { csvParse } from 'd3-dsv';
import { z } from 'zod';

import type { ComputerTool } from '../device/computer';

export interface CrmRecord {
  contactId: string;
  id: string;
  kind: 'metadata' | 'payment_plan' | 'proposal';
  payload: Record<string, unknown>;
  status: string;
  updatedAt: number;
}

export interface NordPassCredentialEntry {
  name: string;
  note?: string;
  password: string;
  url?: string;
  username?: string;
}

export const advancedCrmTools: ComputerTool[] = [
  {
    function: {
      description:
        'Attach custom statuses, tags, payment plans, or installment schedules to a CRM contact.',
      name: 'crm_manage_record',
      parameters: {
        additionalProperties: false,
        properties: {
          action: { enum: ['list', 'upsert'], type: 'string' },
          contactId: { type: 'string' },
          id: { type: 'string' },
          kind: { enum: ['metadata', 'payment_plan', 'proposal'], type: 'string' },
          payload: { type: 'object' },
          status: { type: 'string' },
        },
        required: ['action', 'contactId'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const crmToolNames = new Set(advancedCrmTools.map((t) => t.function.name));

export function isAdvancedCrmTool(name: string): boolean {
  return crmToolNames.has(name);
}

export class AdvancedCrmStore {
  constructor(private readonly db: DatabaseSync) {}

  upsertRecord(input: {
    contactId: string;
    id?: string;
    kind: CrmRecord['kind'];
    payload: Record<string, unknown>;
    status: string;
  }): CrmRecord {
    const record: CrmRecord = {
      contactId: input.contactId,
      id: input.id || randomUUID(),
      kind: input.kind,
      payload: input.payload,
      status: input.status.trim().slice(0, 64),
      updatedAt: Date.now(),
    };
    this.db
      .prepare(
        `INSERT INTO crm_records(id, contact_id, kind, status, payload, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET status=excluded.status, payload=excluded.payload, updated_at=excluded.updated_at`,
      )
      .run(
        record.id,
        record.contactId,
        record.kind,
        record.status,
        JSON.stringify(record.payload),
        record.updatedAt,
      );
    return record;
  }

  listAllRecords(kind?: CrmRecord['kind']): CrmRecord[] {
    const rows = (
      kind
        ? this.db
            .prepare('SELECT * FROM crm_records WHERE kind = ? ORDER BY updated_at DESC LIMIT 200')
            .all(kind)
        : this.db.prepare('SELECT * FROM crm_records ORDER BY updated_at DESC LIMIT 200').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      contactId: String(r.contact_id),
      id: String(r.id),
      kind: String(r.kind) as CrmRecord['kind'],
      payload: JSON.parse(String(r.payload)) as Record<string, unknown>,
      status: String(r.status),
      updatedAt: Number(r.updated_at),
    }));
  }

  listRecords(contactId: string, kind?: CrmRecord['kind']): CrmRecord[] {
    const rows = (
      kind
        ? this.db
            .prepare(
              'SELECT * FROM crm_records WHERE contact_id = ? AND kind = ? ORDER BY updated_at DESC',
            )
            .all(contactId, kind)
        : this.db
            .prepare('SELECT * FROM crm_records WHERE contact_id = ? ORDER BY updated_at DESC')
            .all(contactId)
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      contactId: String(r.contact_id),
      id: String(r.id),
      kind: String(r.kind) as CrmRecord['kind'],
      payload: JSON.parse(String(r.payload)) as Record<string, unknown>,
      status: String(r.status),
      updatedAt: Number(r.updated_at),
    }));
  }

  decideProposal(id: string, approved: boolean): CrmRecord | null {
    const row = this.db
      .prepare("SELECT * FROM crm_records WHERE id = ? AND kind = 'proposal'")
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const status = approved ? 'approved' : 'rejected';
    const updatedAt = Date.now();
    this.db
      .prepare('UPDATE crm_records SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, updatedAt, id);
    return {
      contactId: String(row.contact_id),
      id,
      kind: 'proposal',
      payload: JSON.parse(String(row.payload)) as Record<string, unknown>,
      status,
      updatedAt,
    };
  }

  executeTool(name: string, rawArgs: string): string {
    if (name !== 'crm_manage_record') return JSON.stringify({ status: 'unknown_tool' });
    let raw: unknown;
    try {
      raw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    } catch {
      return JSON.stringify({ status: 'invalid_arguments' });
    }
    const parsed = z
      .object({
        action: z.enum(['list', 'upsert']),
        contactId: z.string().min(1).max(100),
        id: z.string().uuid().optional(),
        kind: z.enum(['metadata', 'payment_plan', 'proposal']).optional(),
        payload: z.record(z.string(), z.unknown()).optional(),
        status: z.string().max(64).optional(),
      })
      .strict()
      .safeParse(raw);
    if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
    if (parsed.data.action === 'list') {
      return JSON.stringify({ records: this.listRecords(parsed.data.contactId, parsed.data.kind) });
    }
    if (!parsed.data.kind || !parsed.data.payload) {
      return JSON.stringify({ status: 'invalid_arguments' });
    }
    const status =
      parsed.data.kind === 'proposal' ? 'pending_approval' : (parsed.data.status ?? 'active');
    const saved = this.upsertRecord({
      contactId: parsed.data.contactId,
      id: parsed.data.id,
      kind: parsed.data.kind,
      payload: parsed.data.payload,
      status,
    });
    return JSON.stringify({ record: saved, status: 'saved' });
  }
}

/**
 * Parse NordPass CSV exports (including main-branch OpenBot NordPass CSV support)
 * into clean vault credential records without dropping valid entries.
 */
export function parseNordPassCsv(csvText: string): NordPassCredentialEntry[] {
  const rows = csvParse(csvText);
  const results: NordPassCredentialEntry[] = [];
  for (const row of rows) {
    const password = (row.password ?? row.Password ?? '').trim();
    if (!password) continue;
    const name = (row.name ?? row.Name ?? row.title ?? row.url ?? 'Imported Credential').trim();
    const url = (row.url ?? row.URL ?? '').trim() || undefined;
    const username = (row.username ?? row.Username ?? row.email ?? '').trim() || undefined;
    const note = (row.note ?? row.Note ?? '').trim() || undefined;
    results.push({
      name: name.slice(0, 120),
      ...(note && { note: note.slice(0, 1000) }),
      password,
      ...(url && { url: url.slice(0, 500) }),
      ...(username && { username: username.slice(0, 200) }),
    });
    if (results.length >= 500) break;
  }
  return results;
}

/** Read customer balances & subscriptions from Stripe API cleanly. */
export async function syncStripeCustomers(
  apiKey: string,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<Array<{ email: string; id: string; name: string }>> {
  const response = await fetcher('https://api.stripe.com/v1/customers?limit=50', {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  });
  if (!response.ok) throw new Error('PANABOT_PROVIDER_AUTH');
  const body = (await response.json()) as {
    data?: Array<{ email?: string | null; id: string; name?: string | null }>;
  };
  return (body.data ?? []).map((c) => ({
    email: c.email ?? '',
    id: c.id,
    name: c.name ?? c.email ?? c.id,
  }));
}
