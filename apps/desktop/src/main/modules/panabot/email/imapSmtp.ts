import { randomUUID } from 'node:crypto';
import { connect as netConnect } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { connect as tlsConnect, type TLSSocket } from 'node:tls';

import { z } from 'zod';

import type { ComputerTool } from '../device/computer';
import type { SystemPermissionGate } from '../device/permissions';

export interface EmailAccountConfig {
  imapHost: string;
  imapPort: number;
  passwordCipher?: string;
  smtpHost: string;
  smtpPort: number;
  tls: boolean;
  username: string;
}

export interface EmailAccountRecord {
  address: string;
  config: EmailAccountConfig;
  id: string;
  label: string;
  updatedAt: number;
}

export interface EmailRuleRecord {
  accountId: string;
  action: { botId?: string; label?: string; type: 'auto_label' | 'forward_to_agent' | 'notify' };
  condition: { fromIncludes?: string; subjectIncludes?: string };
  enabled: boolean;
  id: string;
  name: string;
  updatedAt: number;
}

export interface EmailMessageSummary {
  date: string;
  from: string;
  snippet: string;
  subject: string;
  uid: string;
}

export const emailTools: ComputerTool[] = [
  {
    function: {
      description: 'List configured IMAP/SMTP email accounts in PanaBot.',
      name: 'email_list_accounts',
      parameters: { additionalProperties: false, properties: {}, type: 'object' },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Draft and send an email via a configured SMTP account. Always requires explicit user approval before sending.',
      name: 'email_send',
      parameters: {
        additionalProperties: false,
        properties: {
          accountId: { type: 'string' },
          body: { type: 'string' },
          subject: { type: 'string' },
          to: { type: 'string' },
        },
        required: ['accountId', 'body', 'subject', 'to'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Create or list automated inbox rules for an email account.',
      name: 'email_rules_manage',
      parameters: {
        additionalProperties: false,
        properties: {
          accountId: { type: 'string' },
          action: { enum: ['create', 'list'], type: 'string' },
          fromIncludes: { type: 'string' },
          name: { type: 'string' },
          ruleAction: { enum: ['auto_label', 'forward_to_agent', 'notify'], type: 'string' },
          subjectIncludes: { type: 'string' },
        },
        required: ['accountId', 'action'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const emailToolNames = new Set(emailTools.map((t) => t.function.name));

export function isEmailTool(name: string): boolean {
  return emailToolNames.has(name);
}

const accountConfigSchema = z.object({
  imapHost: z.string().trim().min(1).max(255),
  imapPort: z.number().int().min(1).max(65_535).default(993),
  passwordCipher: z.string().optional(),
  smtpHost: z.string().trim().min(1).max(255),
  smtpPort: z.number().int().min(1).max(65_535).default(465),
  tls: z.boolean().default(true),
  username: z.string().trim().min(1).max(255),
});

export class EmailStore {
  constructor(private readonly db: DatabaseSync) {}

  upsertAccount(input: {
    address: string;
    config: EmailAccountConfig;
    id?: string;
    label: string;
  }): EmailAccountRecord {
    const validated = accountConfigSchema.parse(input.config);
    const record: EmailAccountRecord = {
      address: input.address.trim().slice(0, 254),
      config: validated,
      id: input.id || randomUUID(),
      label: input.label.trim().slice(0, 120),
      updatedAt: Date.now(),
    };
    this.db
      .prepare(
        `INSERT INTO email_accounts(id, label, address, config, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET label=excluded.label, address=excluded.address, config=excluded.config, updated_at=excluded.updated_at`,
      )
      .run(
        record.id,
        record.label,
        record.address,
        JSON.stringify(record.config),
        record.updatedAt,
      );
    return record;
  }

  listAccounts(): EmailAccountRecord[] {
    const rows = this.db
      .prepare(
        'SELECT id, label, address, config, updated_at FROM email_accounts ORDER BY updated_at DESC',
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      address: String(r.address),
      config: JSON.parse(String(r.config)) as EmailAccountConfig,
      id: String(r.id),
      label: String(r.label),
      updatedAt: Number(r.updated_at),
    }));
  }

  removeAccount(id: string): boolean {
    this.db.prepare('DELETE FROM email_rules WHERE account_id = ?').run(id);
    return Number(this.db.prepare('DELETE FROM email_accounts WHERE id = ?').run(id).changes) > 0;
  }

  removeRule(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM email_rules WHERE id = ?').run(id).changes) > 0;
  }

  listAllRules(): EmailRuleRecord[] {
    const rows = this.db
      .prepare(
        'SELECT id, account_id, name, condition, action, enabled, updated_at FROM email_rules ORDER BY updated_at DESC',
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      accountId: String(r.account_id),
      action: JSON.parse(String(r.action)) as EmailRuleRecord['action'],
      condition: JSON.parse(String(r.condition)) as EmailRuleRecord['condition'],
      enabled: Number(r.enabled) === 1,
      id: String(r.id),
      name: String(r.name),
      updatedAt: Number(r.updated_at),
    }));
  }

  saveRule(input: Omit<EmailRuleRecord, 'id' | 'updatedAt'> & { id?: string }): EmailRuleRecord {
    const record: EmailRuleRecord = {
      ...input,
      id: input.id || randomUUID(),
      updatedAt: Date.now(),
    };
    this.db
      .prepare(
        `INSERT INTO email_rules(id, account_id, name, condition, action, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, condition=excluded.condition, action=excluded.action, enabled=excluded.enabled, updated_at=excluded.updated_at`,
      )
      .run(
        record.id,
        record.accountId,
        record.name,
        JSON.stringify(record.condition),
        JSON.stringify(record.action),
        record.enabled ? 1 : 0,
        record.updatedAt,
      );
    return record;
  }

  listRules(accountId: string): EmailRuleRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM email_rules WHERE account_id = ? ORDER BY updated_at DESC')
      .all(accountId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      accountId: String(r.account_id),
      action: JSON.parse(String(r.action)) as EmailRuleRecord['action'],
      condition: JSON.parse(String(r.condition)) as EmailRuleRecord['condition'],
      enabled: Number(r.enabled) === 1,
      id: String(r.id),
      name: String(r.name),
      updatedAt: Number(r.updated_at),
    }));
  }

  matchRules(
    accountId: string,
    message: Pick<EmailMessageSummary, 'from' | 'subject'>,
  ): EmailRuleRecord[] {
    return this.listRules(accountId).filter((rule) => {
      if (!rule.enabled) return false;
      if (
        rule.condition.fromIncludes &&
        !message.from.toLowerCase().includes(rule.condition.fromIncludes.toLowerCase())
      ) {
        return false;
      }
      if (
        rule.condition.subjectIncludes &&
        !message.subject.toLowerCase().includes(rule.condition.subjectIncludes.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }

  async executeTool(
    name: string,
    rawArgs: string,
    gate: SystemPermissionGate | undefined,
    signal: AbortSignal,
    sendViaSmtp?: (input: {
      account: EmailAccountRecord;
      body: string;
      subject: string;
      to: string;
    }) => Promise<{ ok: boolean; status: string }>,
  ): Promise<string> {
    signal.throwIfAborted();
    let raw: unknown;
    try {
      raw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    } catch {
      return JSON.stringify({ status: 'invalid_arguments' });
    }

    if (name === 'email_list_accounts') {
      return JSON.stringify({
        accounts: this.listAccounts().map(({ address, id, label }) => ({ address, id, label })),
      });
    }

    if (name === 'email_rules_manage') {
      const parsed = z
        .object({
          accountId: z.string().uuid(),
          action: z.enum(['create', 'list']),
          fromIncludes: z.string().max(200).optional(),
          name: z.string().max(120).optional(),
          ruleAction: z.enum(['auto_label', 'forward_to_agent', 'notify']).optional(),
          subjectIncludes: z.string().max(200).optional(),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      if (parsed.data.action === 'list') {
        return JSON.stringify({ rules: this.listRules(parsed.data.accountId) });
      }
      const rule = this.saveRule({
        accountId: parsed.data.accountId,
        action: { type: parsed.data.ruleAction ?? 'notify' },
        condition: {
          ...(parsed.data.fromIncludes && { fromIncludes: parsed.data.fromIncludes }),
          ...(parsed.data.subjectIncludes && { subjectIncludes: parsed.data.subjectIncludes }),
        },
        enabled: true,
        name: parsed.data.name || 'Inbox Rule',
      });
      return JSON.stringify({ rule, status: 'created' });
    }

    if (name === 'email_send') {
      const parsed = z
        .object({
          accountId: z.string().uuid(),
          body: z.string().trim().min(1).max(16_000),
          subject: z.string().trim().min(1).max(240),
          to: z.string().trim().email().max(254),
        })
        .strict()
        .safeParse(raw);
      if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
      const account = this.listAccounts().find((a) => a.id === parsed.data.accountId);
      if (!account) return JSON.stringify({ status: 'not_found' });
      if (!gate) return JSON.stringify({ status: 'declined' });
      const approved = await gate.authorize(
        {
          detail: `To: ${parsed.data.to}\nSubject: ${parsed.data.subject}\n\n${parsed.data.body.slice(0, 1000)}`,
          summary: `Send email to ${parsed.data.to}`,
          tier: 'sensitive_write',
          tool: name,
        },
        signal,
      );
      if (!approved) return JSON.stringify({ status: 'declined' });
      if (!sendViaSmtp) return JSON.stringify({ status: 'draft_saved_awaiting_transport' });
      const result = await sendViaSmtp({
        account,
        body: parsed.data.body,
        subject: parsed.data.subject,
        to: parsed.data.to,
      });
      return JSON.stringify(result);
    }

    return JSON.stringify({ status: 'unknown_tool' });
  }
}

const SAFE_EMAIL_ADDRESS = /^[^\s"(),:;<>[\\\]][^\s"(),:;<>@[\\\]]*@[^\s"(),:;<>[\\\]]+$/u;

/**
 * Lightweight RFC 5321 SMTP submission over implicit TLS (port 465) or STARTTLS
 * (port 587) with zero external dependencies. Never transmits AUTH credentials
 * over plaintext TCP.
 */
export async function sendSmtpMessage(options: {
  body: string;
  from: string;
  host: string;
  password: string;
  port: number;
  subject: string;
  tls?: boolean;
  to: string;
  username: string;
}): Promise<{ ok: boolean; status: string }> {
  const cleanHeader = (v: string) => v.replaceAll(/[\r\n]/gu, ' ').trim();
  const cleanEnvelope = (addr: string) => {
    const trimmed = addr.trim();
    if (!SAFE_EMAIL_ADDRESS.test(trimmed)) throw new Error('SMTP_INVALID_ADDRESS');
    return trimmed;
  };
  const fromAddr = cleanEnvelope(options.from);
  const toAddr = cleanEnvelope(options.to);

  let socket: TLSSocket | ReturnType<typeof netConnect> =
    options.tls !== false
      ? tlsConnect({ host: options.host, port: options.port, servername: options.host })
      : netConnect({ host: options.host, port: options.port });

  const readLine = () =>
    new Promise<string>((resolve, reject) => {
      let buf = '';
      const activeSocket = socket;
      const onData = (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        if (!buf.endsWith('\r\n')) return;
        const lines = buf.split('\r\n').filter(Boolean);
        const last = lines.at(-1);
        if (last && /^\d{3} /u.test(last)) {
          cleanup();
          resolve(last);
        }
      };
      const onErr = (err: Error) => {
        cleanup();
        reject(err);
      };
      const onClose = () => {
        cleanup();
        reject(new Error('SMTP_DISCONNECTED'));
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('SMTP_TIMEOUT'));
      }, 15_000);
      const cleanup = () => {
        clearTimeout(timer);
        activeSocket.off('data', onData);
        activeSocket.off('error', onErr);
        activeSocket.off('close', onClose);
        activeSocket.off('end', onClose);
      };
      activeSocket.on('data', onData);
      activeSocket.once('error', onErr);
      activeSocket.once('close', onClose);
      activeSocket.once('end', onClose);
    });

  const cmd = async (line: string, expectedPrefix: string) => {
    socket.write(line + '\r\n');
    const resp = await readLine();
    if (!resp.startsWith(expectedPrefix)) throw new Error(`SMTP_ERROR:${resp}`);
    return resp;
  };

  try {
    const greeting = await readLine();
    if (!greeting.startsWith('220')) throw new Error(`SMTP_GREETING:${greeting}`);
    await cmd('EHLO panabot.local', '250');
    if (options.tls === false) {
      await cmd('STARTTLS', '220');
      const upgraded = await new Promise<TLSSocket>((resolve, reject) => {
        const tlsSock = tlsConnect({
          servername: options.host,
          socket,
        });
        tlsSock.once('secureConnect', () => resolve(tlsSock));
        tlsSock.once('error', reject);
      });
      socket = upgraded;
      await cmd('EHLO panabot.local', '250');
    }
    await cmd('AUTH LOGIN', '334');
    await cmd(Buffer.from(options.username).toString('base64'), '334');
    await cmd(Buffer.from(options.password).toString('base64'), '235');
    await cmd(`MAIL FROM:<${fromAddr}>`, '250');
    await cmd(`RCPT TO:<${toAddr}>`, '250');
    await cmd('DATA', '354');
    const normalizedBody = options.body.replaceAll(/\r?\n/gu, '\r\n');
    const safeBody = normalizedBody.replaceAll(/^\./gmu, '..');
    const mime = [
      `From: <${fromAddr}>`,
      `To: <${toAddr}>`,
      `Subject: ${cleanHeader(options.subject)}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      safeBody,
      '.',
    ].join('\r\n');
    const final = await cmd(mime, '250');
    await cmd('QUIT', '221').catch(() => {});
    return { ok: true, status: final };
  } finally {
    socket.destroy();
  }
}
