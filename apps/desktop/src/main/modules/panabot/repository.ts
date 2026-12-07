import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import type {
  PanabotArtifact,
  PanabotAttachment,
  PanabotBot,
  PanabotCommand,
  PanabotContact,
  PanabotEvent,
  PanabotGroup,
  PanabotModelReceipt,
  PanabotRoutine,
  PanabotRun,
  PanabotRunStatus,
  PanabotScope,
  PanabotSkill,
  PanabotSnapshot,
  PanabotThread,
  PanabotUsageRange,
  PanabotWorkflow,
} from '~common/panabot/contracts';

import { CollaborationStore } from './collaboration';
import type { ConversationSummary } from './conversationContext';
import { conversationKey, readConversationContext } from './conversationContext';
import { AdvancedCrmStore } from './crm/advancedCrm';
import { EmailStore } from './email/imapSmtp';
import { EventWaitStore } from './events/eventBridge';
import { LocalMcpRegistry } from './localMcp';
import { openRepositoryDatabase } from './repositoryDatabase';
import {
  extendedOccurrenceSlot,
  nextExtendedOccurrence,
  routineOccurrence,
} from './repositorySchedule';
import { ScopedMemoryStore } from './scopedMemory';
import { SitePublisherStore } from './sites/publisher';
import { readWorkspaceUsage } from './usage';
import { type BillingUsageStatement, type MatchedUsageCost, readUsageReceipts } from './usageCosts';
import { RichOutputStore } from './visualsAndDashboards';
import { validateWorkflowGraph } from './workflows/graphEngine';

interface Entities {
  artifact: PanabotArtifact;
  attachment: PanabotAttachment;
  bot: PanabotBot;
  contact: PanabotContact;
  conversationSummary: ConversationSummary & { id: string; revision: number };
  group: PanabotGroup;
  routine: PanabotRoutine;
  skill: PanabotSkill;
  thread: PanabotThread;
  workflow: PanabotWorkflow;
}

type Editable = 'bot' | 'contact' | 'group' | 'routine' | 'skill' | 'thread' | 'workflow';
type RunPatch = Partial<Pick<PanabotRun, 'errorDetail' | 'reason' | 'result' | 'questions'>>;

const terminal: ReadonlySet<PanabotRunStatus> = new Set(['succeeded', 'failed', 'cancelled']);
const transitions: Record<PanabotRunStatus, readonly PanabotRunStatus[]> = {
  blocked: ['queued', 'cancelled'],
  cancelled: [],
  failed: [],
  needs_review: ['queued', 'cancelled'],
  paused: ['queued', 'cancelled'],
  queued: ['running', 'paused', 'cancelled', 'blocked'],
  running: [
    'succeeded',
    'failed',
    'needs_review',
    'paused',
    'cancelled',
    'blocked',
    'waiting_user',
  ],
  succeeded: [],
  waiting_user: ['queued', 'cancelled', 'needs_review'],
};

function decode<T>(row: Record<string, unknown>): T {
  return JSON.parse(String(row.data)) as T;
}

function fingerprint(command: PanabotCommand): string {
  // Preserve ordered steps, including their nested inputs, across renderer retries.
  return createHash('sha256')
    .update(
      JSON.stringify(command, (_key, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(
              Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
            )
          : value,
      ),
    )
    .digest('hex');
}

export interface PanabotRunCheckpoint {
  activeModelId: string;
  messagesJson: string;
  requestedFilesJson: string;
  turn: number;
  updatedAt: number;
}

const maxCheckpointBytes = 512_000;

export const DEFAULT_FALLBACK_MODEL_ID = 'deepseek-v4-pro';

export class PanabotRepository {
  private readonly database: DatabaseSync;
  readonly collaboration: CollaborationStore;
  readonly crm: AdvancedCrmStore;
  readonly email: EmailStore;
  readonly eventWaits: EventWaitStore;
  readonly localMcp: LocalMcpRegistry;
  readonly memory: ScopedMemoryStore;
  readonly richOutputs: RichOutputStore;
  readonly sites: SitePublisherStore;
  private closed = false;

  constructor(storageRoot: string, scope: PanabotScope) {
    this.database = openRepositoryDatabase(storageRoot, scope);
    this.collaboration = new CollaborationStore(this.database);
    this.crm = new AdvancedCrmStore(this.database);
    this.email = new EmailStore(this.database);
    this.eventWaits = new EventWaitStore(this.database);
    this.localMcp = new LocalMcpRegistry(this.database);
    this.memory = new ScopedMemoryStore(this.database);
    this.richOutputs = new RichOutputStore(this.database);
    this.sites = new SitePublisherStore(this.database);
  }

  get db(): DatabaseSync {
    return this.database;
  }

  close(): void {
    if (this.closed) return;
    void this.sites.stopPreviews();
    this.database.close();
    this.closed = true;
  }

  private transaction<T>(operation: () => T): T {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.database.isTransaction) this.database.exec('ROLLBACK');
      throw error;
    }
  }

  private emit(type: string, entityId: string, relatedEntityId?: string): void {
    this.database
      .prepare('INSERT INTO events(kind, entity_id, related_entity_id, at) VALUES (?, ?, ?, ?)')
      .run(type, entityId, relatedEntityId ?? null, Date.now());
  }

  events(afterSequence: number, limit = 200): PanabotEvent[] {
    if (
      !Number.isSafeInteger(afterSequence) ||
      afterSequence < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1
    ) {
      throw new Error('PANABOT_INVALID_CURSOR');
    }
    return this.database
      .prepare(
        `SELECT seq AS sequence, kind AS type, entity_id AS entityId, at AS createdAt, related_entity_id AS relatedEntityId
      FROM events WHERE seq > ? ORDER BY seq LIMIT ?`,
      )
      .all(afterSequence, Math.min(limit, 500))
      .map((row) => ({
        createdAt: Number(row.createdAt),
        entityId: String(row.entityId),
        ...(row.relatedEntityId == null ? {} : { relatedEntityId: String(row.relatedEntityId) }),
        sequence: Number(row.sequence),
        type: String(row.type),
      }));
  }

  private entity<K extends keyof Entities>(kind: K, id: string): Entities[K] | null {
    const row = this.database
      .prepare('SELECT data FROM entities WHERE kind = ? AND id = ?')
      .get(kind, id);
    return row ? decode<Entities[K]>(row) : null;
  }

  private all<K extends keyof Entities>(kind: K): Entities[K][] {
    return this.database
      .prepare('SELECT data FROM entities WHERE kind = ? ORDER BY rowid')
      .all(kind)
      .map(decode<Entities[K]>);
  }

  private put<K extends keyof Entities>(kind: K, value: Entities[K]): void {
    const revision = 'revision' in value ? value.revision : 1;
    this.database
      .prepare(
        `INSERT INTO entities(kind, id, revision, data) VALUES (?, ?, ?, ?)
      ON CONFLICT(kind, id) DO UPDATE SET data=excluded.data, revision=excluded.revision`,
      )
      .run(kind, value.id, revision, JSON.stringify(value));
    this.emit(`${kind}.saved`, value.id);
  }

  private edit<K extends Editable>(
    kind: K,
    input: { expectedRevision?: number; id?: string },
  ): { current: Entities[K] | null; id: string; revision: number } {
    if (!input.id) {
      if (input.expectedRevision !== undefined && input.expectedRevision !== 0)
        throw new Error('PANABOT_REVISION_CONFLICT');
      return { current: null, id: randomUUID(), revision: 1 };
    }
    const current = this.entity(kind, input.id);
    if (!current) throw new Error('PANABOT_NOT_FOUND');
    if (input.expectedRevision !== current.revision) throw new Error('PANABOT_REVISION_CONFLICT');
    return { current, id: current.id, revision: current.revision + 1 };
  }

  private bot(id: string): PanabotBot {
    const bot = this.entity('bot', id);
    if (!bot) throw new Error('PANABOT_NOT_FOUND');
    if (bot.archived) throw new Error('PANABOT_BOT_ARCHIVED');
    return bot;
  }

  snapshot(): PanabotSnapshot {
    // Keep the event cursor and all projections on the same SQLite read snapshot in the presence of another connection.
    if (this.database.isTransaction) return this.readSnapshot();
    this.database.exec('BEGIN');
    try {
      const result = this.readSnapshot();
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.database.isTransaction) this.database.exec('ROLLBACK');
      throw error;
    }
  }

  private readSnapshot(): PanabotSnapshot {
    const sequence = this.database
      .prepare('SELECT COALESCE(MAX(seq), 0) AS value FROM events')
      .get();
    const recent = this.database
      .prepare(
        "SELECT data FROM runs ORDER BY json_extract(data, '$.updatedAt') DESC, created_at DESC, rowid DESC LIMIT 65",
      )
      .all();
    return {
      artifacts: this.all('artifact'),
      attachments: this.all('attachment'),
      bots: this.all('bot'),
      contacts: this.all('contact'),
      groups: this.all('group'),
      routines: this.all('routine').map((routine) =>
        routine.computerGrant?.botRevision === this.getBot(routine.botId)?.revision
          ? routine
          : { ...routine, computerGrant: undefined },
      ),
      hasOlderRuns: recent.length > 64,
      runs: recent.slice(0, 64).map(decode<PanabotRun>),
      sequence: Number(sequence?.value ?? 0),
      skills: this.all('skill'),
      threads: this.all('thread'),
      workflows: this.all('workflow'),
    };
  }

  usage(range: PanabotUsageRange) {
    return readWorkspaceUsage(this.database, range);
  }

  usageReceipts(history: BillingUsageStatement) {
    return readUsageReceipts(this.database, history);
  }

  saveMatchedUsageCosts(matches: MatchedUsageCost[]) {
    if (matches.length === 0) return;
    this.transaction(() => {
      const insert = this.database.prepare(
        'INSERT INTO matched_usage_costs (receipt_id, ledger_id, cost_micro_usd) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      );
      for (const { receiptId, ledgerId, costMicroUsd } of matches)
        insert.run(receiptId, ledgerId, costMicroUsd);
    });
  }

  history(botId: string, before?: string, threadId?: string | null) {
    if (threadId && this.entity('thread', threadId)?.botId !== botId)
      throw new Error('PANABOT_NOT_FOUND');
    const where =
      "json_extract(data, '$.botId') = ?" +
      (threadId === undefined ? '' : " AND json_extract(data, '$.threadId') IS ?");
    const filters = threadId === undefined ? [botId] : [botId, threadId];
    const order = ' ORDER BY created_at DESC, rowid DESC LIMIT 25';
    const cursor = before
      ? this.database
          .prepare('SELECT rowid, created_at FROM runs WHERE id = ? AND ' + where)
          .get(before, ...filters)
      : undefined;
    if (before && !cursor) throw new Error('PANABOT_INVALID_CURSOR');
    const rows = cursor
      ? this.database
          .prepare(
            'SELECT data FROM runs WHERE ' + where + ' AND (created_at, rowid) < (?, ?)' + order,
          )
          .all(...filters, cursor.created_at, cursor.rowid)
      : this.database.prepare('SELECT data FROM runs WHERE ' + where + order).all(...filters);
    return { more: rows.length > 24, runs: rows.slice(0, 24).map(decode<PanabotRun>) };
  }

  conversationContext(run: PanabotRun) {
    return this.transaction(() => {
      const id = conversationKey(this.database, run);
      if (id === undefined) return;
      return readConversationContext(this.database, run, this.entity('conversationSummary', id));
    });
  }

  saveConversationSummary(run: PanabotRun, summary: ConversationSummary): void {
    this.transaction(() => {
      if (this.getRun(run.id)?.status !== 'running') return;
      const id = conversationKey(this.database, run);
      if (id === undefined) return;
      const saved = this.entity('conversationSummary', id);
      if (saved && saved.throughSequence >= summary.throughSequence) return;
      this.put('conversationSummary', { ...summary, id, revision: (saved?.revision ?? 0) + 1 });
    });
  }

  execute(command: PanabotCommand): PanabotSnapshot {
    this.transaction(() => {
      const hash = fingerprint(command);
      const receipt = this.database
        .prepare('SELECT fingerprint FROM command_receipts WHERE id = ?')
        .get(command.commandId);
      if (receipt) {
        if (receipt.fingerprint !== hash) throw new Error('PANABOT_COMMAND_CONFLICT');
        return;
      }
      this.apply(command);
      this.database
        .prepare('INSERT INTO command_receipts(id, fingerprint) VALUES (?, ?)')
        .run(command.commandId, hash);
    });
    return this.snapshot();
  }

  private apply(command: PanabotCommand): void {
    switch (command.type) {
      case 'saveContact': {
        const { id, revision } = this.edit('contact', command);
        const { company, email, name, notes, phone, stage } = command;
        this.put('contact', { company, email, id, name, notes, phone, revision, stage });
        return;
      }
      case 'saveWorkflow': {
        if (command.steps[0]?.ifPreviousIncludes) throw new Error('PANABOT_INVALID_INPUT');
        for (const step of command.steps) this.bot(step.botId);
        if (command.graph) {
          validateWorkflowGraph(command.graph);
          for (const node of command.graph.nodes) {
            if (node.kind === 'agent' && node.botId) this.bot(node.botId);
          }
        }
        const { id, revision } = this.edit('workflow', command);
        this.put('workflow', {
          ...(command.graph && { graph: command.graph }),
          id,
          name: command.name,
          revision,
          steps: command.steps,
        });
        return;
      }
      case 'startWorkflow': {
        const workflow = this.entity('workflow', command.id);
        if (!workflow || workflow.revision !== command.expectedRevision)
          throw new Error('PANABOT_REVISION_CONFLICT');
        const contact = command.contactId ? this.entity('contact', command.contactId) : null;
        if (command.contactId && !contact) throw new Error('PANABOT_NOT_FOUND');
        const executionId = randomUUID();
        let previousId: string | null = null;
        for (const [index, step] of workflow.steps.entries()) {
          const context = contact
            ? '\nSelected contact:\n' +
              JSON.stringify({
                company: contact.company,
                email: contact.email,
                name: contact.name,
                notes: contact.notes,
                phone: contact.phone,
                stage: contact.stage,
              })
            : '';
          const run = this.enqueue(
            this.bot(step.botId),
            command.prompt + context + '\n\n' + step.instruction,
            [],
            null,
            null,
            0,
            {
              workflow: {
                executionId,
                id: workflow.id,
                name: workflow.name,
                step: index + 1,
                ...(step.ifPreviousIncludes && { ifPreviousIncludes: step.ifPreviousIncludes }),
              },
            },
          );
          if (previousId)
            this.database
              .prepare('UPDATE runs SET predecessor_id = ? WHERE id = ?')
              .run(previousId, run.id);
          previousId = run.id;
        }
        this.emit('workflow.started', workflow.id, executionId);
        return;
      }
      case 'saveBot': {
        const edit = this.edit('bot', command);
        const portrait = command.portrait === undefined ? edit.current?.portrait : command.portrait;
        const fallbackModel =
          command.fallbackModel === undefined
            ? edit.current
              ? edit.current.fallbackModel
              : DEFAULT_FALLBACK_MODEL_ID
            : command.fallbackModel;
        this.put('bot', {
          archived: edit.current?.archived ?? false,
          ...(fallbackModel !== undefined && { fallbackModel }),
          id: edit.id,
          instructions: command.instructions,
          model: command.model,
          name: command.name,
          ...(portrait && { portrait }),
          reasoningEffort: command.reasoningEffort,
          revision: edit.revision,
        });
        return;
      }
      case 'archiveBot': {
        const { current, revision } = this.edit('bot', command);
        if (current!.archived === command.archived) return;
        this.put('bot', { ...current!, archived: command.archived, revision });
        if (command.archived) {
          for (const routine of this.all('routine')) {
            if (routine.botId === command.id && routine.enabled) {
              this.put('routine', { ...routine, enabled: false, revision: routine.revision + 1 });
            }
          }
        }
        return;
      }
      case 'saveGroup':
      case 'saveSkill': {
        const botIds = [...new Set(command.botIds)];
        for (const botId of botIds) this.bot(botId);
        if (command.type === 'saveGroup') {
          if (!botIds.length) throw new Error('PANABOT_GROUP_EMPTY');
          const { id, revision } = this.edit('group', command);
          this.put('group', { botIds, id, name: command.name, revision });
        } else {
          const { id, revision } = this.edit('skill', command);
          this.put('skill', { botIds, content: command.content, id, name: command.name, revision });
        }
        return;
      }
      case 'saveRoutine': {
        this.bot(command.botId);
        const { current, id, revision } = this.edit('routine', command);
        const now = Date.now();
        const nextAt = command.scheduleRule
          ? nextExtendedOccurrence(command.scheduleRule, now)
          : routineOccurrence(command.time, command.timezone, now, 'next').at;
        const sameActiveSchedule =
          current?.enabled &&
          command.enabled &&
          current.time === command.time &&
          current.timezone === command.timezone &&
          JSON.stringify(current.scheduleRule ?? null) ===
            JSON.stringify(command.scheduleRule ?? null);
        this.put('routine', {
          botId: command.botId,
          enabled: command.enabled,
          id,
          name: command.name,
          nextAt: sameActiveSchedule ? current.nextAt : nextAt,
          prompt: command.prompt,
          revision,
          ...(command.scheduleRule && { scheduleRule: command.scheduleRule }),
          time: command.time,
          timezone: command.timezone,
        });
        return;
      }
      case 'saveThread': {
        this.bot(command.botId);
        const { current, id, revision } = this.edit('thread', command);
        if (current && current.botId !== command.botId) throw new Error('PANABOT_NOT_FOUND');
        this.put('thread', {
          botId: command.botId,
          createdAt: current?.createdAt ?? Date.now(),
          id,
          name: command.name,
          revision,
        });
        return;
      }
      case 'startRun': {
        const attachmentIds = [...new Set(command.attachmentIds ?? [])];
        for (const id of attachmentIds)
          if (!this.getAttachment(id)) throw new Error('PANABOT_NOT_FOUND');
        const bot = this.bot(command.botId);
        const group = command.groupId ? this.entity('group', command.groupId) : null;
        if (command.groupId && !group?.botIds.includes(bot.id))
          throw new Error('PANABOT_NOT_FOUND');
        if (command.threadId && this.entity('thread', command.threadId)?.botId !== bot.id)
          throw new Error('PANABOT_NOT_FOUND');
        const { threadId, walletOrganizationId } = command;
        const root = this.enqueue(bot, command.prompt, attachmentIds, group?.id ?? null, null, 0, {
          origin: 'chat',
          threadId,
          walletOrganizationId,
        });
        if (group) {
          this.collaboration.postChannelMessage({
            artifactIds: attachmentIds,
            content: command.prompt,
            groupId: group.id,
            senderId: 'user',
            senderKind: 'user',
            senderName: 'User',
          });
          let ordinal = 0;
          for (const memberId of group.botIds) {
            if (memberId === bot.id) continue;
            this.enqueue(
              this.bot(memberId),
              command.prompt,
              attachmentIds,
              group.id,
              root.id,
              ++ordinal,
              { walletOrganizationId },
            );
          }
        }
        return;
      }
      case 'cancelRun': {
        const run = this.getRun(command.id);
        if (!run) throw new Error('PANABOT_NOT_FOUND');
        for (const child of this.children(run.id)) this.updateStatus(child, 'cancelled', {});
        this.updateStatus(run, 'cancelled', {});
        return;
      }
      case 'cancelWorkflow': {
        const steps = this.database
          .prepare(
            "SELECT data FROM runs WHERE json_extract(data, '$.workflow.executionId') = ? ORDER BY rowid DESC",
          )
          .all(command.executionId);
        if (!steps.length) throw new Error('PANABOT_NOT_FOUND');
        // Stop dependents first so their cancellation cannot be emitted twice
        // when an earlier step is stopped in the same transaction.
        for (const step of steps) this.updateStatus(decode<PanabotRun>(step), 'cancelled', {});
        return;
      }
      case 'answerRun': {
        const run = this.getRun(command.id);
        const last = run?.questions?.at(-1);
        if (!run || run.status !== 'waiting_user' || !last || last.answer !== null)
          throw new Error('PANABOT_STATUS_CONFLICT');
        const questions = [...run.questions!.slice(0, -1), { ...last, answer: command.answer }];
        this.updateStatus(run, 'queued', { questions });
        return;
      }
      case 'retryRun': {
        const run = this.getRun(command.id);
        if (!run) throw new Error('PANABOT_NOT_FOUND');
        if (run.status !== command.expectedStatus) throw new Error('PANABOT_STATUS_CONFLICT');
        this.bot(run.botId);
        if (run.status === 'needs_review' || run.status === 'failed') {
          if (run.status === 'needs_review' && run.workflow && command.reviewConfirmed) {
            // Retry the same logical step after explicit review. Keep its
            // previous receipts and the downstream steps' dependency intact.
            this.updateStatus(run, 'queued', { result: '' });
            this.emit('run.retried', run.id);
            return;
          }
          // A grouped branch can already have had external effects. Its ambiguous result cannot satisfy its parent.
          if (run.groupId || run.parentId || run.workflow) throw new Error('PANABOT_GROUP_REVIEW');
          if (this.database.prepare('SELECT id FROM runs WHERE retry_of = ?').get(run.id)) return;
          const now = Date.now();
          const replacement: PanabotRun = {
            ...run,
            createdAt: now,
            id: randomUUID(),
            reason: null,
            requests: [],
            result: '',
            status: 'queued',
            updatedAt: now,
          };
          this.insertRun(replacement, 0, run.id);
          this.emit('run.retried', run.id, replacement.id);
        } else {
          if (run.parentId && this.getRun(run.parentId)?.status !== 'queued')
            throw new Error('PANABOT_GROUP_REVIEW');
          this.updateStatus(run, 'queued', { result: '' });
        }
        return;
      }
    }
  }

  private enqueue(
    bot: PanabotBot,
    prompt: string,
    attachmentIds: string[],
    groupId: string | null,
    parentId: string | null,
    ordinal: number,
    context?: Pick<
      PanabotRun,
      'origin' | 'routine' | 'threadId' | 'walletOrganizationId' | 'workflow'
    >,
  ): PanabotRun {
    const skills = this.all('skill').filter((skill) => skill.botIds.includes(bot.id));
    const instructions = [
      bot.instructions,
      ...skills.map((skill) => `Skill ${skill.name} (v${skill.revision})\n${skill.content}`),
    ]
      .filter(Boolean)
      .join('\n\n');
    const now = Date.now();
    const run: PanabotRun = {
      ...context,
      attachmentIds,
      botId: bot.id,
      createdAt: now,
      groupId,
      id: randomUUID(),
      instructions,
      model: bot.model,
      parentId,
      prompt,
      reason: null,
      reasoningEffort: bot.reasoningEffort,
      result: '',
      status: 'queued',
      updatedAt: now,
    };
    this.insertRun(run, ordinal);
    return run;
  }

  private insertRun(run: PanabotRun, ordinal: number, retryOf?: string) {
    this.database
      .prepare(
        'INSERT INTO runs(id, parent_id, retry_of, ordinal, status, created_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        run.id,
        run.parentId ?? null,
        retryOf ?? null,
        ordinal,
        run.status,
        run.createdAt,
        JSON.stringify(run),
      );
    this.emit('run.queued', run.id);
  }

  getRun(id: string): PanabotRun | null {
    const row = this.database.prepare('SELECT data FROM runs WHERE id = ?').get(id);
    return row ? decode<PanabotRun>(row) : null;
  }

  private children(id: string): PanabotRun[] {
    return this.database
      .prepare('SELECT data FROM runs WHERE parent_id = ? ORDER BY ordinal')
      .all(id)
      .map(decode<PanabotRun>);
  }

  /** The returned run is already claimed. A second worker cannot start the same turn. */
  nextQueuedRun(excludeBotIds?: ReadonlySet<string>): PanabotRun | null {
    return this.transaction(() => {
      const excluded = excludeBotIds?.size ? [...excludeBotIds] : [];
      const excludeClause = excluded.length
        ? `AND json_extract(r.data, '$.botId') NOT IN (${excluded.map(() => '?').join(', ')})`
        : '';
      while (true) {
        const row = this.database
          .prepare(
            `SELECT r.data FROM runs r WHERE r.status = 'queued'
        ${excludeClause}
        AND (r.predecessor_id IS NULL OR EXISTS (SELECT 1 FROM runs p WHERE p.id = r.predecessor_id
          AND (p.status = 'succeeded' OR (
            p.status = 'cancelled' AND json_extract(p.data, '$.reason') = 'PANABOT_WORKFLOW_CONDITION'
          ))))
        AND NOT EXISTS (SELECT 1 FROM runs c WHERE c.parent_id = r.id AND c.status NOT IN ('succeeded', 'failed', 'cancelled'))
        AND (r.parent_id IS NULL OR (
          EXISTS (SELECT 1 FROM runs parent WHERE parent.id = r.parent_id AND parent.status = 'queued')
          AND NOT EXISTS (SELECT 1 FROM runs sibling WHERE sibling.parent_id = r.parent_id
            AND sibling.ordinal < r.ordinal AND sibling.status NOT IN ('succeeded', 'failed', 'cancelled'))
        )) ORDER BY r.created_at, r.rowid LIMIT 1`,
          )
          .get(...excluded);
        if (!row) return null;
        const run = decode<PanabotRun>(row);
        let previous: string | undefined;
        if (run.workflow && run.workflow.step > 1) {
          const earlier = this.database
            .prepare(
              `WITH RECURSIVE upstream(id, predecessor_id, depth) AS (
             SELECT id, predecessor_id, 0 FROM runs WHERE id = ?
             UNION ALL
             SELECT p.id, p.predecessor_id, depth + 1
             FROM upstream JOIN runs p ON p.id = upstream.predecessor_id WHERE depth < 12
           )
           SELECT r.data FROM upstream JOIN runs r ON r.id = upstream.id
           WHERE r.status = 'succeeded' AND depth > 0 ORDER BY depth LIMIT 1`,
            )
            .get(run.id);
          previous = earlier && decode<PanabotRun>(earlier).result;
          const term = run.workflow.ifPreviousIncludes;
          if (term && !previous?.toLowerCase().includes(term.toLowerCase())) {
            this.updateStatus(run, 'cancelled', { reason: 'PANABOT_WORKFLOW_CONDITION' });
            continue;
          }
        }
        this.updateStatus(run, 'running', {});
        const claimed = this.getRun(run.id)!;
        if (previous !== undefined)
          return {
            ...claimed,
            prompt: claimed.prompt + '\n\nPrevious workflow step result:\n' + previous,
          };
        const children = this.children(run.id);
        if (!children.length) return claimed;
        // Keep the user-authored prompt on disk. The dispatch copy receives the exact committed child results.
        const reports = children.map(({ botId, reason, result, status }) => ({
          botId,
          reason,
          result,
          status,
        }));
        return {
          ...claimed,
          prompt: `${claimed.prompt}\n\nSynthesize the following teammate results for this task:\n${JSON.stringify(reports)}`,
        };
      }
    });
  }

  private updateStatus(run: PanabotRun, status: PanabotRunStatus, patch: RunPatch): boolean {
    if (terminal.has(run.status) || !transitions[run.status].includes(status)) return false;
    const updated: PanabotRun = { ...run, reason: null, ...patch, status, updatedAt: Date.now() };
    const cleanDetail = patch.errorDetail
      ?.replaceAll(/\p{Cc}/gu, ' ')
      .trim()
      .slice(0, 220);
    if (cleanDetail) updated.errorDetail = cleanDetail;
    else delete updated.errorDetail;
    if (status !== 'running' && updated.requests)
      updated.requests = updated.requests.map((receipt) =>
        receipt.status === 'sent' ? { ...receipt, status: 'uncertain' } : receipt,
      );
    this.database
      .prepare('UPDATE runs SET status = ?, data = ? WHERE id = ? AND status = ?')
      .run(status, JSON.stringify(updated), run.id, run.status);
    if (terminal.has(status)) {
      this.database.prepare('DELETE FROM run_checkpoints WHERE run_id = ?').run(run.id);
    }
    this.emit(`run.${status}`, run.id);
    if (
      run.workflow &&
      (status === 'failed' ||
        (status === 'cancelled' && patch.reason !== 'PANABOT_WORKFLOW_CONDITION'))
    ) {
      for (const row of this.database
        .prepare('SELECT data FROM runs WHERE predecessor_id = ?')
        .all(run.id)) {
        this.updateStatus(decode<PanabotRun>(row), 'cancelled', {
          reason: 'PANABOT_PREVIOUS_STEP_STOPPED',
        });
      }
    }
    return true;
  }

  transitionRun(id: string, status: PanabotRunStatus, patch: RunPatch = {}): boolean {
    return this.transaction(() => {
      const run = this.getRun(id);
      return run ? this.updateStatus(run, status, patch) : false;
    });
  }

  saveRunCheckpoint(runId: string, checkpoint: Omit<PanabotRunCheckpoint, 'updatedAt'>): boolean {
    if (
      Buffer.byteLength(checkpoint.messagesJson, 'utf8') +
        Buffer.byteLength(checkpoint.requestedFilesJson, 'utf8') >
      maxCheckpointBytes
    ) {
      return false;
    }
    return this.transaction(() => {
      if (!this.getRun(runId)) return false;
      this.database
        .prepare(
          `INSERT INTO run_checkpoints(run_id, turn, active_model_id, messages_json, requested_files_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(run_id) DO UPDATE SET
             turn = excluded.turn,
             active_model_id = excluded.active_model_id,
             messages_json = excluded.messages_json,
             requested_files_json = excluded.requested_files_json,
             updated_at = excluded.updated_at`,
        )
        .run(
          runId,
          checkpoint.turn,
          checkpoint.activeModelId,
          checkpoint.messagesJson,
          checkpoint.requestedFilesJson,
          Date.now(),
        );
      return true;
    });
  }

  loadRunCheckpoint(runId: string): PanabotRunCheckpoint | null {
    const row = this.database
      .prepare(
        'SELECT turn, active_model_id, messages_json, requested_files_json, updated_at FROM run_checkpoints WHERE run_id = ?',
      )
      .get(runId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      activeModelId: String(row.active_model_id),
      messagesJson: String(row.messages_json),
      requestedFilesJson: String(row.requested_files_json),
      turn: Number(row.turn),
      updatedAt: Number(row.updated_at),
    };
  }

  clearRunCheckpoint(runId: string): void {
    this.database.prepare('DELETE FROM run_checkpoints WHERE run_id = ?').run(runId);
  }

  askUser(id: string, question: string): boolean {
    return this.transaction(() => {
      const run = this.getRun(id);
      if (run?.status !== 'running' || (run.questions?.length ?? 0) >= 6) return false;
      return this.updateStatus(run, 'waiting_user', {
        questions: [...(run.questions ?? []), { answer: null, prompt: question }],
      });
    });
  }

  recordDispatch(id: string, organizationId: string | null, model?: string): string {
    return this.transaction(() => {
      const run = this.getRun(id);
      if (run?.status !== 'running') throw new Error('PANABOT_STATUS_CONFLICT');
      const receipt: PanabotModelReceipt = {
        dispatchedAt: Date.now(),
        id: randomUUID(),
        model: model ?? run.model,
        organizationId,
        status: 'sent',
      };
      run.requests = [...(run.requests ?? []), receipt];
      this.database.prepare('UPDATE runs SET data = ? WHERE id = ?').run(JSON.stringify(run), id);
      this.emit('model.dispatched', id, receipt.id);
      return receipt.id;
    });
  }

  settleRequest(
    id: string,
    receiptId: string,
    status: 'completed' | 'declined',
    metrics?: Pick<
      PanabotModelReceipt,
      'resolvedModelId' | 'totalTokens' | 'usage' | 'walletCharge'
    >,
  ) {
    this.transaction(() => {
      const run = this.getRun(id);
      const receipt = run?.requests?.find((item) => item.id === receiptId);
      if (!run || receipt?.status !== 'sent') return;
      receipt.status = status;
      Object.assign(receipt, metrics);
      this.database.prepare('UPDATE runs SET data = ? WHERE id = ?').run(JSON.stringify(run), id);
      this.emit('model.' + status, id, receiptId);
    });
  }

  appendRunEvent(runId: string, type: string): void {
    this.transaction(() => {
      if (!this.getRun(runId)) throw new Error('PANABOT_NOT_FOUND');
      this.emit(type, runId);
    });
  }

  recordAccountMemorySaved(runId: string): void {
    this.transaction(() => {
      const run = this.getRun(runId);
      if (run?.status !== 'succeeded' || run.memorySaved) return;
      run.memorySaved = true;
      this.database
        .prepare('UPDATE runs SET data = ? WHERE id = ?')
        .run(JSON.stringify(run), runId);
      this.emit('account-memory.saved', runId);
    });
  }

  recoverInterrupted(): number {
    return this.transaction(() => {
      const active = this.database
        .prepare("SELECT data FROM runs WHERE status = 'running'")
        .all()
        .map(decode<PanabotRun>);
      for (const run of active) this.updateStatus(run, 'needs_review', { reason: 'interrupted' });
      return active.length;
    });
  }

  nextRoutineAt(): number | null {
    const enabled = this.all('routine').filter((routine) => routine.enabled);
    return enabled.length ? Math.min(...enabled.map((routine) => routine.nextAt)) : null;
  }

  pauseRevokedWork(grantedAt: number) {
    this.transaction(() => {
      for (const row of this.database
        .prepare("SELECT data FROM runs WHERE status = 'queued'")
        .all()) {
        this.updateStatus(decode<PanabotRun>(row), 'paused', {
          reason: 'PANABOT_CONSENT_REQUIRED',
        });
      }
      for (const routine of this.all('routine')) {
        let nextAt = routine.nextAt;
        if (routine.enabled && routine.nextAt <= grantedAt) {
          nextAt = routine.scheduleRule
            ? nextExtendedOccurrence(routine.scheduleRule, grantedAt)
            : routineOccurrence(routine.time, routine.timezone, grantedAt, 'next').at;
        }
        if (routine.computerGrant || nextAt !== routine.nextAt)
          this.put('routine', { ...routine, computerGrant: undefined, nextAt });
      }
    });
  }

  claimDueRoutines(now = Date.now()): number {
    return this.transaction(() => {
      let count = 0;
      for (const routine of this.all('routine')) {
        if (!routine.enabled || routine.nextAt > now) continue;
        const slotKey = routine.scheduleRule
          ? extendedOccurrenceSlot(routine.scheduleRule, routine.nextAt)
          : routineOccurrence(routine.time, routine.timezone, now, 'previous').day;
        const nextAt = routine.scheduleRule
          ? nextExtendedOccurrence(routine.scheduleRule, now)
          : routineOccurrence(routine.time, routine.timezone, now, 'next').at;
        const claimed = this.database
          .prepare(
            `INSERT INTO routine_occurrences(routine_id, scheduled_for) VALUES (?, ?)
          ON CONFLICT(routine_id, scheduled_for) DO NOTHING`,
          )
          .run(routine.id, slotKey);
        if (claimed.changes) {
          const run = this.enqueue(this.bot(routine.botId), routine.prompt, [], null, null, 0, {
            routine: { id: routine.id, revision: routine.revision },
          });
          this.database
            .prepare(
              'UPDATE routine_occurrences SET run_id = ? WHERE routine_id = ? AND scheduled_for = ?',
            )
            .run(run.id, routine.id, slotKey);
          this.emit('routine.fired', routine.id);
          count++;
        }
        this.put('routine', { ...routine, nextAt });
      }
      return count;
    });
  }

  getBot(id: string): PanabotBot | null {
    return this.entity('bot', id);
  }

  getRoutine(id: string): PanabotRoutine | null {
    return this.entity('routine', id);
  }

  setRoutineComputer(id: string, revision: number, botRevision?: number) {
    return this.transaction(() => {
      const routine = this.getRoutine(id);
      if (!routine || routine.revision !== revision) throw new Error('PANABOT_REVISION_CONFLICT');
      if (
        botRevision !== undefined &&
        (!routine.enabled || this.bot(routine.botId).revision !== botRevision)
      )
        throw new Error('PANABOT_REVISION_CONFLICT');
      this.put('routine', {
        ...routine,
        computerGrant:
          botRevision === undefined ? undefined : { botRevision, grantedAt: Date.now() },
      });
      this.emit('routine.computer', id);
    });
  }

  routineAllowsComputer(run: PanabotRun) {
    if (!run.routine) return false;
    const routine = this.getRoutine(run.routine.id);
    const grant = routine?.computerGrant;
    const bot = this.getBot(run.botId);
    return !!(
      grant &&
      routine.enabled &&
      routine.revision === run.routine.revision &&
      run.botId === routine.botId &&
      grant.grantedAt <= run.createdAt &&
      bot &&
      !bot.archived &&
      bot.revision === grant.botRevision &&
      this.database
        .prepare('SELECT 1 FROM routine_occurrences WHERE run_id = ? AND routine_id = ?')
        .get(run.id, routine.id)
    );
  }

  getAttachment(id: string): PanabotAttachment | null {
    return this.entity('attachment', id);
  }
  getArtifact(id: string): PanabotArtifact | null {
    return this.entity('artifact', id);
  }

  addAttachment(attachment: PanabotAttachment): void {
    this.transaction(() => this.addFile('attachment', attachment));
  }

  addArtifact(runId: string, artifact: PanabotArtifact): void {
    this.transaction(() => {
      if (artifact.runId !== runId || !this.getRun(runId)) throw new Error('PANABOT_NOT_FOUND');
      this.addFile('artifact', artifact);
    });
  }

  /** Publish the staged output and finish the claimed run as one commit. */
  completeRun(runId: string, result: string, output: PanabotArtifact | PanabotArtifact[]): boolean {
    return this.transaction(() => {
      const artifacts = Array.isArray(output) ? output : [output];
      if (!artifacts.length || artifacts.some((artifact) => artifact.runId !== runId))
        throw new Error('PANABOT_FILE_CONFLICT');
      const run = this.getRun(runId);
      if (run?.status !== 'running') return false;
      for (const file of artifacts) this.addFile('artifact', file);
      return this.updateStatus(run, 'succeeded', { result });
    });
  }

  private addFile(
    kind: 'attachment' | 'artifact',
    file: PanabotArtifact | PanabotAttachment,
  ): void {
    const existing = this.entity(kind, file.id);
    if (existing) {
      if (
        existing.name !== file.name ||
        existing.size !== file.size ||
        existing.createdAt !== file.createdAt ||
        ('runId' in existing && 'runId' in file && existing.runId !== file.runId)
      )
        throw new Error('PANABOT_FILE_CONFLICT');
      return;
    }
    this.put(kind, file);
  }
}
