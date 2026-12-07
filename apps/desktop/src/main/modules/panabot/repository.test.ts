import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PanabotScope } from '~common/panabot/contracts';

import { PanabotRepository } from './repository';
import { routineOccurrence } from './repositorySchedule';
import { readUsageRange } from './usage';
import { matchUsageCosts, readBillingUsageStatement } from './usageCosts';
import { readCommand } from './validation';

describe('PanabotRepository with a real private SQLite database', () => {
  let directory: string;
  const opened: PanabotRepository[] = [];
  const personal = { organizationId: null, ownerKey: 'account-A' };

  function open(scope: PanabotScope = personal) {
    const repo = new PanabotRepository(directory, scope);
    opened.push(repo);
    return repo;
  }

  function newBot(repo: PanabotRepository, name = 'Reader') {
    const snapshot = repo.execute({
      commandId: randomUUID(),
      instructions: 'Summarize documents',
      model: 'test-model',
      name,
      type: 'saveBot',
    });
    return snapshot.bots.find((bot) => bot.name === name)!;
  }

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'panabot-repository-'));
  });

  afterEach(() => {
    for (const repo of opened.splice(0)) repo.close();
    vi.useRealTimers();
    rmSync(directory, { force: true, recursive: true });
  });

  it('separates personal and organization data and keeps the database private', () => {
    const a = open();
    const bot = newBot(a);
    const [scopeFolder] = readdirSync(path.join(directory, 'panabot'));
    if (process.platform !== 'win32') {
      expect(
        statSync(path.join(directory, 'panabot', scopeFolder, 'panabot.sqlite3')).mode & 0o077,
      ).toBe(0);
    }
    const org = open({ ...personal, organizationId: 'A/../B' });
    const other = open({ ...personal, ownerKey: 'account-B' });
    expect(org.snapshot().bots).toEqual([]);
    expect(other.events(0)).toEqual([]);
    expect(() =>
      org.execute({ botId: bot.id, commandId: randomUUID(), prompt: 'test', type: 'startRun' }),
    ).toThrow('PANABOT_NOT_FOUND');
    a.close();
    expect(open().snapshot().bots).toEqual([bot]);
  });

  it('keeps a summary inside its conversation and excludes later prompts when resuming a waiting turn', () => {
    const repo = open();
    const bot = newBot(repo);
    const other = newBot(repo, 'Other');
    const [thread] = repo.execute({
      botId: bot.id,
      commandId: randomUUID(),
      name: 'Separate conversation',
      type: 'saveThread',
    }).threads;
    const [group] = repo.execute({
      botIds: [bot.id],
      commandId: randomUUID(),
      name: 'Separate group',
      type: 'saveGroup',
    }).groups;
    const claim = (
      prompt: string,
      options: { botId?: string; groupId?: string; threadId?: string } = {},
    ) => {
      repo.execute({
        botId: bot.id,
        commandId: randomUUID(),
        prompt,
        type: 'startRun',
        ...options,
      });
      return repo.nextQueuedRun()!;
    };
    const waiting = claim('A request that will finish late');
    expect(repo.askUser(waiting.id, 'Which month?')).toBe(true);
    for (let turn = 1; turn <= 7; turn++) {
      const run = claim('Later message ' + turn);
      repo.transitionRun(run.id, 'succeeded', { result: 'Later response ' + turn });
    }
    const compaction = claim('Summarize this conversation');
    const compacted = repo.conversationContext(compaction)!.candidates.at(-1)!;
    repo.saveConversationSummary(compaction, {
      text: 'The main conversation summary',
      throughSequence: compacted.sequence,
    });
    repo.transitionRun(compaction.id, 'succeeded', { result: 'Done' });

    for (const options of [{ threadId: thread.id }, { botId: other.id }, { groupId: group.id }]) {
      const isolated = claim('A separate conversation', options);
      expect(repo.conversationContext(isolated)).toEqual({
        candidates: [],
        recent: [],
        summary: undefined,
      });
      repo.transitionRun(isolated.id, 'succeeded', { result: 'Separate response' });
    }

    repo.execute({
      answer: 'February',
      commandId: randomUUID(),
      id: waiting.id,
      type: 'answerRun',
    });
    const resumed = repo.nextQueuedRun()!;
    expect(resumed.id).toBe(waiting.id);
    expect(repo.conversationContext(resumed)).toEqual({
      candidates: [],
      recent: [],
      summary: undefined,
    });
    repo.transitionRun(resumed.id, 'succeeded', { result: 'February it is' });

    const context = repo.conversationContext(claim('Follow up'));
    expect(context?.summary?.text).toBe('The main conversation summary');
    expect(context?.recent.at(-1)).toMatchObject({ result: 'February it is' });
    expect(context?.recent.every(({ result }) => result !== 'Separate response')).toBe(true);
  });

  it('commits revisions, event cursors and idempotency receipts once across connections and restarts', () => {
    const a = open();
    const b = open();
    const command = {
      commandId: randomUUID(),
      instructions: 'Read',
      model: 'test',
      name: 'Reader',
      type: 'saveBot',
    } as const;
    const first = a.execute(command);
    expect(b.execute(command)).toEqual(first);
    expect(() => b.execute({ ...command, name: 'different operation' })).toThrow(
      'PANABOT_COMMAND_CONFLICT',
    );
    const [bot] = first.bots;
    a.execute({
      ...command,
      commandId: randomUUID(),
      expectedRevision: 1,
      id: bot.id,
      name: 'Updated',
    });
    expect(() =>
      b.execute({ ...command, commandId: randomUUID(), expectedRevision: 1, id: bot.id }),
    ).toThrow('PANABOT_REVISION_CONFLICT');
    expect(b.events(first.sequence)).toEqual([
      expect.objectContaining({ entityId: bot.id, sequence: first.sequence + 1 }),
    ]);
    a.close();
    b.close();
    expect(open().execute(command).bots).toEqual([
      expect.objectContaining({ id: bot.id, name: 'Updated', revision: 2 }),
    ]);
  });

  it('edits an existing agent portrait, retains it on model or name edits and can restore the original random look', () => {
    const repo = open();
    const bot = newBot(repo);
    const portrait = { face: 'mouth', glasses: 'square', hat: 'beret', type: 'star' } as const;
    const edit = {
      id: bot.id,
      instructions: bot.instructions,
      model: bot.model,
      name: bot.name,
      type: 'saveBot',
    } as const;
    const [changed] = repo.execute({
      ...edit,
      commandId: randomUUID(),
      expectedRevision: bot.revision,
      portrait,
    }).bots;
    expect(changed.portrait).toEqual(portrait);
    const [renamed] = repo.execute({
      ...edit,
      commandId: randomUUID(),
      expectedRevision: changed.revision,
      name: 'Editor',
    }).bots;
    expect(renamed.portrait).toEqual(portrait);
    repo.close();
    const restarted = open();
    expect(restarted.snapshot().bots[0]).toEqual(renamed);
    expect(() =>
      restarted.execute({
        ...edit,
        commandId: randomUUID(),
        expectedRevision: changed.revision,
        portrait: null,
      }),
    ).toThrow('PANABOT_REVISION_CONFLICT');
    const [reset] = restarted.execute({
      ...edit,
      commandId: randomUUID(),
      expectedRevision: renamed.revision,
      name: renamed.name,
      portrait: null,
    }).bots;
    expect(reset.portrait).toBeUndefined();
    expect(reset.id).toBe(bot.id);
  });

  it('persists custom avatar color and safe raster customImage while rejecting SVG or invalid hex colors', () => {
    const repo = open();
    const bot = newBot(repo);
    const customImage =
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    const [updated] = repo.execute({
      commandId: randomUUID(),
      expectedRevision: bot.revision,
      id: bot.id,
      instructions: bot.instructions,
      model: bot.model,
      name: bot.name,
      portrait: { color: '#8b5cf6', customImage, type: 'cat' },
      type: 'saveBot',
    }).bots;
    expect(updated.portrait).toEqual({ color: '#8b5cf6', customImage, type: 'cat' });

    expect(() =>
      readCommand({
        commandId: randomUUID(),
        expectedRevision: updated.revision,
        id: bot.id,
        instructions: bot.instructions,
        model: bot.model,
        name: bot.name,
        portrait: { customImage: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
        type: 'saveBot',
      }),
    ).toThrow('PANABOT_INVALID_INPUT');

    expect(() =>
      readCommand({
        commandId: randomUUID(),
        expectedRevision: updated.revision,
        id: bot.id,
        instructions: bot.instructions,
        model: bot.model,
        name: bot.name,
        portrait: { color: 'red' },
        type: 'saveBot',
      }),
    ).toThrow('PANABOT_INVALID_INPUT');
  });

  it('runs an ordered workflow against a frozen contact, and never dispatches its dependent step first', () => {
    const repo = open(),
      second = open();
    const bot = newBot(repo);
    const contact = repo.execute({
      commandId: randomUUID(),
      company: 'Tea Co',
      email: '',
      name: 'Kim',
      notes: 'Prefers tea',
      phone: '',
      stage: 'lead',
      type: 'saveContact',
    }).contacts[0];
    const input = {
      commandId: randomUUID(),
      name: 'Proposal',
      steps: [
        { botId: bot.id, instruction: 'Draft' },
        { botId: bot.id, instruction: 'Revise' },
      ],
      type: 'saveWorkflow' as const,
    };
    const workflow = repo.execute(input).workflows[0];
    expect(() =>
      repo.execute({ ...input, steps: [{ botId: bot.id, instruction: 'Different' }] }),
    ).toThrow('PANABOT_COMMAND_CONFLICT');
    const command = {
      commandId: randomUUID(),
      contactId: contact.id,
      expectedRevision: 1,
      id: workflow.id,
      prompt: 'Prepare proposal',
      type: 'startWorkflow' as const,
    };
    expect(repo.execute(command).runs).toHaveLength(2);
    expect(second.execute(command).runs).toHaveLength(2);
    repo.execute({
      commandId: randomUUID(),
      company: 'New Co',
      email: '',
      expectedRevision: 1,
      id: contact.id,
      name: 'Kim',
      notes: '',
      phone: '',
      stage: 'customer',
      type: 'saveContact',
    });
    const first = second.nextQueuedRun()!;
    expect(first.workflow?.step).toBe(1);
    expect(first.prompt).toContain('Tea Co');
    expect(repo.nextQueuedRun()).toBeNull();
    second.transitionRun(first.id, 'succeeded', { result: 'draft from first step' });
    const last = repo.nextQueuedRun()!;
    expect(last.workflow?.step).toBe(2);
    expect(last.prompt).toContain('draft from first step');
    expect(last.prompt).not.toContain('New Co');
    expect(open({ ...personal, organizationId: 'other' }).snapshot().contacts).toEqual([]);
    repo.execute({ ...command, commandId: randomUUID() });
    const future = repo.nextQueuedRun()!;
    repo.transitionRun(future.id, 'failed');
    expect(repo.nextQueuedRun()).toBeNull();
    expect(
      repo
        .snapshot()
        .runs.find(
          (run) =>
            run.workflow?.executionId === future.workflow?.executionId && run.workflow?.step === 2,
        )?.status,
    ).toBe('cancelled');
  });

  it('resumes an uncertain workflow step only after confirmation and retains its receipts and successor', () => {
    const scope = { ...personal, organizationId: 'acme' };
    let repo = open(scope);
    const bot = newBot(repo);
    const [workflow] = repo.execute({
      commandId: randomUUID(),
      name: 'Briefing',
      steps: [
        { botId: bot.id, instruction: 'Research' },
        { botId: bot.id, instruction: 'Summarize' },
      ],
      type: 'saveWorkflow',
    }).workflows;
    expect(
      repo.execute({
        commandId: randomUUID(),
        expectedRevision: workflow.revision,
        id: workflow.id,
        prompt: 'Prepare a briefing',
        type: 'startWorkflow',
      }).runs,
    ).toHaveLength(2);
    const first = repo.nextQueuedRun()!;
    const oldReceipt = repo.recordDispatch(first.id, 'acme');
    repo.transitionRun(first.id, 'needs_review', { reason: 'PANABOT_REQUEST_UNCERTAIN' });
    const retry = {
      commandId: randomUUID(),
      expectedStatus: 'needs_review',
      id: first.id,
      type: 'retryRun',
    } as const;
    expect(repo.nextQueuedRun()).toBeNull();
    repo.close();
    repo = open(scope);
    expect(repo.nextQueuedRun()).toBeNull();
    expect(() => repo.execute(retry)).toThrow('PANABOT_GROUP_REVIEW');
    const confirmed = { ...retry, reviewConfirmed: true } as const;
    const retried = repo.execute(confirmed).runs.find((run) => run.id === first.id);
    expect(repo.execute(confirmed).runs).toHaveLength(2);
    expect(retried).toMatchObject({
      requests: [{ id: oldReceipt, status: 'uncertain' }],
      status: 'queued',
      workflow: first.workflow,
    });
    expect(() => repo.execute({ ...confirmed, commandId: randomUUID() })).toThrow(
      'PANABOT_STATUS_CONFLICT',
    );
    expect(repo.nextQueuedRun()?.id).toBe(first.id);
    expect(repo.nextQueuedRun()).toBeNull();
    const newReceipt = repo.recordDispatch(first.id, 'acme');
    repo.settleRequest(first.id, newReceipt, 'completed', { totalTokens: 20 });
    repo.transitionRun(first.id, 'succeeded', { result: 'Research findings' });
    const second = repo.nextQueuedRun()!;
    expect(second.workflow).toMatchObject({ executionId: first.workflow!.executionId, step: 2 });
    expect(second.prompt).toContain('Previous workflow step result:\nResearch findings');
    expect(repo.getRun(first.id)?.requests).toMatchObject([
      { id: oldReceipt, status: 'uncertain' },
      { id: newReceipt, status: 'completed', totalTokens: 20 },
    ]);
  });

  it('stops just one execution atomically while preserving completed steps and other executions', () => {
    const repo = open();
    const bot = newBot(repo);
    const [workflow] = repo.execute({
      commandId: randomUUID(),
      name: 'Briefing',
      steps: ['Research', 'Draft', 'Review'].map((instruction) => ({ botId: bot.id, instruction })),
      type: 'saveWorkflow',
    }).workflows;
    const start = {
      commandId: randomUUID(),
      expectedRevision: workflow.revision,
      id: workflow.id,
      prompt: 'Prepare a briefing',
      type: 'startWorkflow',
    } as const;
    repo.execute(start);
    repo.execute(start);
    const first = repo.nextQueuedRun()!;
    repo.transitionRun(first.id, 'succeeded', { result: 'Preserve this result' });
    const second = repo.nextQueuedRun()!;
    const receipt = repo.recordDispatch(second.id, null);
    repo.execute({ ...start, commandId: randomUUID() });
    const before = repo.snapshot().sequence;
    const stop = {
      commandId: randomUUID(),
      executionId: first.workflow!.executionId,
      type: 'cancelWorkflow',
    } as const;
    expect(() => open({ ...personal, organizationId: 'other' }).execute(stop)).toThrow(
      'PANABOT_NOT_FOUND',
    );
    const snapshot = repo.execute(stop);
    expect(repo.execute(stop)).toEqual(snapshot);
    const execution = snapshot.runs.filter((it) => it.workflow?.executionId === stop.executionId);
    expect(execution.sort((a, b) => a.workflow!.step - b.workflow!.step)).toMatchObject([
      { id: first.id, result: 'Preserve this result', status: 'succeeded' },
      { id: second.id, requests: [{ id: receipt, status: 'uncertain' }], status: 'cancelled' },
      { status: 'cancelled' },
    ]);
    expect(repo.events(before).filter((event) => event.type === 'run.cancelled')).toHaveLength(2);
    const next = repo.nextQueuedRun()!;
    expect(next.workflow).toMatchObject({ id: workflow.id, step: 1 });
    expect(next.workflow?.executionId).not.toBe(stop.executionId);
  });

  it('upgrades local v1 storage while keeping existing bots and receipts', () => {
    const repo = open(),
      bot = newBot(repo);
    repo.close();
    const [folder] = readdirSync(path.join(directory, 'panabot'));
    const old = new DatabaseSync(path.join(directory, 'panabot', folder, 'panabot.sqlite3'));
    try {
      old.exec(
        'DROP INDEX events_kind_time; DROP TABLE matched_usage_costs; DROP INDEX runs_by_thread; DROP INDEX runs_by_bot; DROP INDEX runs_by_update; DROP INDEX runs_successors; ALTER TABLE runs DROP COLUMN predecessor_id; DELETE FROM __local_database_migrations WHERE version >= 2',
      );
    } finally {
      old.close();
    }
    const upgraded = open();
    expect(upgraded.snapshot().bots).toEqual([bot]);
    expect(upgraded.snapshot().workflows).toEqual([]);
  });

  it('pages persisted missions without duplicates across a concurrent insert and identical timestamps', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T09:00:00Z'));
    const repo = open(),
      bot = newBot(repo),
      other = newBot(repo, 'Other');
    const start = (botId: string) =>
      repo.execute({ botId, commandId: randomUUID(), prompt: 'test', type: 'startRun' });
    for (let i = 0; i < 70; i++) start(bot.id);
    const recent = repo.snapshot();
    expect(recent.hasOlderRuns).toBe(true);
    expect(recent.runs).toHaveLength(64);
    const a = repo.history(bot.id);
    expect(a.more).toBe(true);
    start(bot.id);
    const b = repo.history(bot.id, a.runs.at(-1)!.id);
    const c = repo.history(bot.id, b.runs.at(-1)!.id);
    expect(c.more).toBe(false);
    expect(new Set([...a.runs, ...b.runs, ...c.runs].map((run) => run.id)).size).toBe(70);
    expect(() => repo.history(other.id, a.runs[0].id)).toThrow('PANABOT_INVALID_CURSOR');
  });

  it('keeps the matched USD amount of an older Auto receipt across reopen without changing its tokens', () => {
    vi.useFakeTimers();
    const dispatchedAt = Date.parse('2026-12-01T10:31:52.676Z');
    vi.setSystemTime(dispatchedAt);
    const repo = open();
    const [bot] = repo.execute({
      commandId: randomUUID(),
      instructions: 'Summarize',
      model: 'openrouter/auto',
      name: 'Auto',
      type: 'saveBot',
    }).bots;
    repo.execute({ botId: bot.id, commandId: randomUUID(), prompt: 'Fixture', type: 'startRun' });
    const run = repo.nextQueuedRun()!;
    const receiptId = repo.recordDispatch(run.id, 'team');
    vi.setSystemTime(dispatchedAt + 3000);
    repo.settleRequest(run.id, receiptId, 'completed', { totalTokens: 702 });
    const range = readUsageRange({
      endDate: '2026-12-01',
      startDate: '2026-12-01',
      timeZone: 'UTC',
    });
    expect(repo.usage(range).totals).toMatchObject({
      estimatedCostUsd: null,
      processedTokens: 702,
      unpricedRecords: 1,
    });
    const history = readBillingUsageStatement([
      {
        completionTokens: 142,
        costEstimated: false,
        costMicroUsd: '8',
        createdAt: new Date(dispatchedAt + 3000).toISOString(),
        id: 'metered-702',
        modelId: 'mimo-v2.6-pro',
        settlementStatus: 'shadow',
        totalTokens: 702,
      },
    ]);
    const matches = matchUsageCosts(repo.usageReceipts(history), history);
    expect(matches).toEqual([{ costMicroUsd: 8, ledgerId: 'metered-702', receiptId }]);
    repo.saveMatchedUsageCosts(matches);
    repo.saveMatchedUsageCosts(matches);
    repo.close();
    const reopened = open();
    expect(reopened.usage(range)).toMatchObject({
      daily: [{ estimatedCostUsd: 0.000008, processedTokens: 702 }],
      totals: { estimatedCostUsd: 0.000008, processedTokens: 702, unpricedRecords: 0 },
    });
    expect(reopened.getRun(run.id)?.requests?.[0]?.usage).toBeUndefined();
    expect(
      open({ ...personal, organizationId: 'team' }).usage(range).totals.estimatedCostUsd,
    ).toBeNull();
  });

  it('reports scoped usage beyond the conversation snapshot in the requested local dates', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T22:00:00Z'));
    const repo = open();
    const team = open({ ...personal, organizationId: 'team' });
    const first = newBot(repo);
    const second = newBot(repo, 'Scholar');
    const teamBot = newBot(team);
    const run = (database: PanabotRepository, botId: string) => {
      database.execute({ botId, commandId: randomUUID(), prompt: 'Fixture', type: 'startRun' });
      return database.nextQueuedRun()!.id;
    };
    const paid = run(repo, first.id);
    repo.settleRequest(paid, repo.recordDispatch(paid, null), 'completed', {
      totalTokens: 12,
      usage: { cachedInput: 2, costUsd: 0.02, output: 4, uncachedInput: 6 },
    });
    repo.settleRequest(paid, repo.recordDispatch(paid, null), 'declined');
    repo.transitionRun(paid, 'succeeded', { result: 'Done' });
    const legacy = run(repo, second.id);
    repo.settleRequest(legacy, repo.recordDispatch(legacy, null), 'completed', { totalTokens: 5 });
    repo.transitionRun(legacy, 'succeeded', { result: 'Done' });
    const teamRun = run(team, teamBot.id);
    team.settleRequest(teamRun, team.recordDispatch(teamRun, 'team'), 'completed', {
      totalTokens: 100,
    });
    team.transitionRun(teamRun, 'succeeded', { result: 'Done' });

    vi.setSystemTime(new Date('2026-11-30T05:00:00Z'));
    for (let index = 0; index < 65; index++) repo.transitionRun(run(repo, first.id), 'succeeded');
    expect(repo.snapshot().runs.some(({ id }) => id === paid)).toBe(false);
    const range = readUsageRange({
      endDate: '2026-11-30',
      startDate: '2026-11-29',
      timeZone: 'Asia/Tehran',
    });
    expect(repo.usage(range)).toMatchObject({
      daily: [
        { date: '2026-11-29', estimatedCostUsd: null, processedTokens: 0 },
        { date: '2026-11-30', estimatedCostUsd: 0.02, processedTokens: 17 },
      ],
      totals: {
        assistantMessages: 2,
        cachedInput: 2,
        estimatedCostUsd: 0.02,
        output: 4,
        processedTokens: 17,
        sessions: 2,
        turns: 2,
        unpricedRecords: 1,
      },
    });
    expect(repo.usage({ ...range, agentId: second.id })).toMatchObject({
      totals: { cachedInput: null, estimatedCostUsd: null, processedTokens: 5 },
    });
    expect(team.usage(range).totals.processedTokens).toBe(100);
    expect(repo.usage({ ...range, agentId: teamBot.id }).totals.processedTokens).toBe(0);
    expect(() => readUsageRange({ ...range, timeZone: 'Made/Up' })).toThrow('PANABOT_REQUEST');
    expect(() => readUsageRange({ ...range, startDate: '2025-01-01' })).toThrow('PANABOT_REQUEST');
  });

  it('rejects a conversation identifier or cursor that belongs to another bot or conversation', () => {
    const repo = open();
    const firstBot = newBot(repo);
    const secondBot = newBot(repo, 'Other');
    const saveThread = (name: string) =>
      repo
        .execute({ botId: firstBot.id, commandId: randomUUID(), name, type: 'saveThread' })
        .threads.find((thread) => thread.name === name)!;
    const firstThread = saveThread('First');
    const secondThread = saveThread('Second');
    const startRun = (botId: string, threadId: string) =>
      repo.execute({ botId, commandId: randomUUID(), prompt: 'Hello', threadId, type: 'startRun' });
    expect(() => startRun(secondBot.id, firstThread.id)).toThrow('PANABOT_NOT_FOUND');
    const run = startRun(firstBot.id, firstThread.id).runs[0];
    expect(repo.history(firstBot.id, undefined, firstThread.id).runs).toEqual([run]);
    expect(repo.history(firstBot.id, undefined, null).runs).toEqual([]);
    expect(() => repo.history(firstBot.id, run.id, secondThread.id)).toThrow(
      'PANABOT_INVALID_CURSOR',
    );
    repo.close();
    expect(open().snapshot().threads).toEqual([firstThread, secondThread]);
  });

  it('leaves data in place when an unknown migration version is opened', () => {
    const a = open();
    newBot(a);
    a.close();
    const [folder] = readdirSync(path.join(directory, 'panabot'));
    const file = path.join(directory, 'panabot', folder, 'panabot.sqlite3');
    const future = new DatabaseSync(file);
    try {
      future
        .prepare('INSERT INTO __local_database_migrations VALUES (?, ?, ?, ?)')
        .run(
          Number(
            future.prepare('SELECT MAX(version) AS v FROM __local_database_migrations').get()!.v,
          ) + 1,
          'future',
          'a',
          0,
        );
      expect(() => open()).toThrow('newer than this application');
      expect(future.prepare("SELECT count(*) AS n FROM entities WHERE kind='bot'").get()).toEqual({
        n: 1,
      });
    } finally {
      future.close();
    }
  });

  it('freezes model/instructions/skill revision/attachments and rejects unregistered input', () => {
    const a = open();
    const bot = newBot(a);
    const {
      skills: [skill],
    } = a.execute({
      botIds: [bot.id],
      commandId: randomUUID(),
      content: 'First version',
      name: 'Summaries',
      type: 'saveSkill',
    });
    const attachment = { createdAt: Date.now(), id: randomUUID(), name: 'report.md', size: 8 };
    const command = {
      attachmentIds: [attachment.id],
      botId: bot.id,
      commandId: randomUUID(),
      prompt: 'Read report',
      type: 'startRun',
    } as const;
    expect(() => a.execute({ ...command, attachmentIds: [...command.attachmentIds] })).toThrow(
      'PANABOT_NOT_FOUND',
    );
    a.addAttachment(attachment);
    const created = a.execute({ ...command, attachmentIds: [...command.attachmentIds] }).runs[0];
    a.execute({
      botIds: [bot.id],
      commandId: randomUUID(),
      content: 'Second version',
      expectedRevision: 1,
      id: skill.id,
      name: 'Summaries',
      type: 'saveSkill',
    });
    a.execute({
      commandId: randomUUID(),
      expectedRevision: 1,
      id: bot.id,
      instructions: 'New instructions',
      model: 'different-model',
      name: bot.name,
      type: 'saveBot',
    });
    expect(a.nextQueuedRun()).toMatchObject({
      attachmentIds: [attachment.id],
      id: created.id,
      instructions: expect.stringContaining('First version'),
      model: bot.model,
    });
    expect(a.getRun(created.id)?.instructions).not.toContain('Second version');
    expect(a.nextQueuedRun()).toBeNull();
    expect(() => a.addArtifact('missing', { ...attachment, runId: 'missing' })).toThrow(
      'PANABOT_NOT_FOUND',
    );
    const artifact = { ...attachment, id: randomUUID(), runId: created.id };
    a.addArtifact(created.id, artifact);
    expect(a.getArtifact(artifact.id)).toEqual(artifact);
  });

  it('recovers uncertain work for human review and ignores late completion after cancellation', () => {
    const a = open();
    const bot = newBot(a);
    a.execute({ botId: bot.id, commandId: randomUUID(), prompt: 'work', type: 'startRun' });
    const started = a.nextQueuedRun()!;
    a.close();
    const b = open();
    expect(b.recoverInterrupted()).toBe(1);
    expect(b.recoverInterrupted()).toBe(0);
    expect(b.getRun(started.id)?.status).toBe('needs_review');
    expect(b.nextQueuedRun()).toBeNull();
    b.execute({ commandId: randomUUID(), id: started.id, type: 'cancelRun' });
    expect(b.transitionRun(started.id, 'succeeded', { result: 'late' })).toBe(false);
    expect(b.getRun(started.id)).toMatchObject({ result: '', status: 'cancelled' });
  });

  it('publishes an artifact and the successful result atomically and ignores late output', () => {
    const repo = open();
    const bot = newBot(repo);
    const start = {
      botId: bot.id,
      commandId: randomUUID(),
      prompt: 'report',
      type: 'startRun',
    } as const;
    repo.execute(start);
    const run = repo.nextQueuedRun()!;
    const artifact = {
      createdAt: Date.now(),
      id: randomUUID(),
      name: 'result.md',
      runId: run.id,
      size: 12,
    };
    expect(repo.completeRun(run.id, 'first', artifact)).toBe(true);
    const completed = repo.snapshot();
    expect(completed.artifacts).toEqual([artifact]);
    expect(completed.runs[0]).toMatchObject({ result: 'first', status: 'succeeded' });
    expect(repo.completeRun(run.id, 'second', { ...artifact, id: randomUUID() })).toBe(false);
    expect(repo.snapshot()).toEqual(completed);
    repo.execute({ ...start, commandId: randomUUID() });
    const conflict = repo.nextQueuedRun()!;
    expect(() =>
      repo.completeRun(conflict.id, 'text', { ...artifact, runId: conflict.id }),
    ).toThrow('PANABOT_FILE_CONFLICT');
    expect(repo.getRun(conflict.id)?.status).toBe('running');
    repo.execute({ commandId: randomUUID(), id: conflict.id, type: 'cancelRun' });
    expect(
      repo.completeRun(conflict.id, 'late', { ...artifact, id: randomUUID(), runId: conflict.id }),
    ).toBe(false);
    expect(repo.snapshot().artifacts).toEqual([artifact]);
  });

  it.each(['blocked', 'paused'] as const)(
    'requeues a known %s job under the original id after an explicit retry',
    (status) => {
      const repo = open();
      const bot = newBot(repo);
      const {
        runs: [run],
      } = repo.execute({
        botId: bot.id,
        commandId: randomUUID(),
        prompt: 'report',
        type: 'startRun',
      });
      repo.transitionRun(run.id, status, { reason: 'unavailable' });
      const retry = {
        commandId: randomUUID(),
        expectedStatus: status,
        id: run.id,
        type: 'retryRun',
      } as const;
      const retried = repo.execute(retry);
      expect(retried.runs).toHaveLength(1);
      expect(retried.runs[0]).toMatchObject({ id: run.id, reason: null, status: 'queued' });
      expect(repo.execute(retry)).toEqual(retried);
      expect(() => repo.execute({ ...retry, commandId: randomUUID() })).toThrow(
        'PANABOT_STATUS_CONFLICT',
      );
    },
  );

  it('explicitly replays an ambiguous standalone job once from its frozen input, keeping the original evidence', () => {
    const repo = open();
    const bot = newBot(repo);
    repo.execute({ botId: bot.id, commandId: randomUUID(), prompt: 'initial', type: 'startRun' });
    const old = repo.nextQueuedRun()!;
    repo.transitionRun(old.id, 'needs_review', { reason: 'uncertain' });
    repo.execute({
      commandId: randomUUID(),
      expectedRevision: 1,
      id: bot.id,
      instructions: 'new instructions',
      model: 'new-model',
      name: bot.name,
      type: 'saveBot',
    });
    const retry = {
      commandId: randomUUID(),
      expectedStatus: 'needs_review',
      id: old.id,
      type: 'retryRun',
    } as const;
    const after = repo.execute(retry);
    const next = after.runs.find(({ id }) => id !== old.id)!;
    expect(next).toMatchObject({
      instructions: old.instructions,
      model: old.model,
      prompt: old.prompt,
      status: 'queued',
    });
    expect(repo.getRun(old.id)).toMatchObject({ reason: 'uncertain', status: 'needs_review' });
    expect(repo.events(0)).toContainEqual(
      expect.objectContaining({ entityId: old.id, relatedEntityId: next.id, type: 'run.retried' }),
    );
    expect(repo.execute({ ...retry, commandId: randomUUID() }).runs).toHaveLength(2);
  });

  it('serializes group members and synthesizes committed results in the leader dispatch copy', () => {
    const a = open();
    const b = open();
    const leader = newBot(a, 'Lead');
    const first = newBot(a, 'First');
    const second = newBot(a, 'Second');
    const {
      groups: [group],
    } = a.execute({
      botIds: [leader.id, first.id, second.id],
      commandId: randomUUID(),
      name: 'Editors',
      type: 'saveGroup',
    });
    const command = {
      botId: leader.id,
      commandId: randomUUID(),
      groupId: group.id,
      prompt: 'Group task',
      type: 'startRun',
    } as const;
    const three = a.execute(command);
    expect(three.runs).toHaveLength(3);
    expect(b.execute(command).runs).toHaveLength(3);
    const step = a.nextQueuedRun()!;
    expect(step.botId).toBe(first.id);
    expect(b.nextQueuedRun()).toBeNull();
    a.transitionRun(step.id, 'succeeded', { result: 'First report' });
    const last = b.nextQueuedRun()!;
    expect(last.botId).toBe(second.id);
    b.transitionRun(last.id, 'failed', { reason: 'model_unavailable' });
    const synthesis = a.nextQueuedRun()!;
    expect(synthesis.botId).toBe(leader.id);
    expect(synthesis.prompt).toContain('First report');
    expect(synthesis.prompt).toContain('model_unavailable');
    expect(a.getRun(synthesis.id)?.prompt).toBe('Group task');
  });

  it('cancels a root and every outstanding child and rolls back invalid group commands', () => {
    const a = open();
    const lead = newBot(a, 'Lead');
    const writer = newBot(a, 'Writer');
    const {
      groups: [group],
    } = a.execute({
      botIds: [lead.id, writer.id],
      commandId: randomUUID(),
      name: 'Group',
      type: 'saveGroup',
    });
    const { runs } = a.execute({
      botId: lead.id,
      commandId: randomUUID(),
      groupId: group.id,
      prompt: 'Task',
      type: 'startRun',
    });
    const root = runs.find((run) => !run.parentId)!;
    const child = a.nextQueuedRun()!;
    a.transitionRun(child.id, 'needs_review', { reason: 'uncertain' });
    expect(() =>
      a.execute({
        commandId: randomUUID(),
        expectedStatus: 'needs_review',
        id: child.id,
        type: 'retryRun',
      }),
    ).toThrow('PANABOT_GROUP_REVIEW');
    a.execute({ commandId: randomUUID(), id: root.id, type: 'cancelRun' });
    expect(a.transitionRun(child.id, 'succeeded')).toBe(false);
    expect(a.nextQueuedRun()).toBeNull();
    expect(a.snapshot().runs.every((run) => run.status === 'cancelled')).toBe(true);
    a.execute({
      archived: true,
      commandId: randomUUID(),
      expectedRevision: 1,
      id: writer.id,
      type: 'archiveBot',
    });
    const before = a.snapshot();
    expect(() =>
      a.execute({
        botId: lead.id,
        commandId: randomUUID(),
        groupId: group.id,
        prompt: 'Again',
        type: 'startRun',
      }),
    ).toThrow('PANABOT_BOT_ARCHIVED');
    expect(a.snapshot()).toEqual(before);
  });

  it('coalesces a missed period once across two schedulers and pausing skips paused time', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T04:00:00Z'));
    const a = open();
    const b = open();
    const bot = newBot(a);
    const save = {
      botId: bot.id,
      commandId: randomUUID(),
      enabled: true,
      name: 'Morning',
      prompt: 'Prepare notes',
      time: '09:00',
      timezone: 'Asia/Tehran',
      type: 'saveRoutine',
    } as const;
    const {
      routines: [routine],
    } = a.execute(save);
    expect(a.nextRoutineAt()).toBe(Date.parse('2026-01-01T05:30:00Z'));
    vi.setSystemTime(new Date('2026-01-12T08:00:00Z'));
    expect(a.claimDueRoutines()).toBe(1);
    expect(b.claimDueRoutines()).toBe(0);
    expect(b.snapshot().runs).toHaveLength(1);
    expect(a.nextRoutineAt()).toBe(Date.parse('2026-01-13T05:30:00Z'));
    a.execute({
      ...save,
      commandId: randomUUID(),
      enabled: false,
      expectedRevision: 1,
      id: routine.id,
    });
    vi.setSystemTime(new Date('2026-03-12T08:00:00Z'));
    expect(a.claimDueRoutines()).toBe(0);
    expect(b.nextRoutineAt()).toBeNull();
    b.execute({ ...save, commandId: randomUUID(), expectedRevision: 2, id: routine.id });
    expect(b.claimDueRoutines()).toBe(0);
    expect(b.nextRoutineAt()).toBe(Date.parse('2026-03-13T05:30:00Z'));
  });

  it('grants desktop control only to occurrences of the authorized schedule and stops honoring revoked grants', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T08:00:00Z'));
    const repo = open();
    const bot = newBot(repo);
    const make = (name: string) =>
      repo
        .execute({
          botId: bot.id,
          commandId: randomUUID(),
          enabled: true,
          name,
          prompt: name,
          time: '09:00',
          timezone: 'UTC',
          type: 'saveRoutine',
        })
        .routines.find((routine) => routine.name === name)!;
    const chosen = make('Chosen schedule');
    const other = make('Other schedule');
    repo.setRoutineComputer(chosen.id, chosen.revision, bot.revision);
    vi.setSystemTime(new Date('2026-01-01T09:01:00Z'));
    expect(repo.claimDueRoutines()).toBe(2);
    const reopened = open();
    const runs = reopened.snapshot().runs;
    const selected = runs.find((run) => run.routine?.id === chosen.id)!;
    const unselected = runs.find((run) => run.routine?.id === other.id)!;
    expect(reopened.routineAllowsComputer(selected)).toBe(true);
    expect(reopened.routineAllowsComputer(unselected)).toBe(false);
    expect(reopened.routineAllowsComputer({ ...selected, id: randomUUID() })).toBe(false);
    reopened.setRoutineComputer(chosen.id, chosen.revision);
    expect(reopened.routineAllowsComputer(selected)).toBe(false);
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    reopened.setRoutineComputer(chosen.id, chosen.revision, bot.revision);
    expect(reopened.routineAllowsComputer(selected)).toBe(false);
    reopened.pauseRevokedWork(Date.now());
    expect(reopened.getRoutine(chosen.id)?.computerGrant).toBeUndefined();
  });

  it('skips a missing spring minute and chooses only the first copy of a repeated autumn minute', () => {
    const next = (time: string, at: string) =>
      new Date(
        routineOccurrence(time, 'America/New_York', Date.parse(at), 'next').at,
      ).toISOString();
    expect(next('02:20', '2026-03-08T05:00:00Z')).toBe('2026-03-09T06:20:00.000Z');
    expect(next('01:20', '2026-11-01T04:00:00Z')).toBe('2026-11-01T05:20:00.000Z');
    expect(next('01:20', '2026-11-01T05:30:00Z')).toBe('2026-11-02T06:20:00.000Z');
    expect(() => routineOccurrence('24:31', 'UTC', Date.now(), 'next')).toThrow();
    expect(() => routineOccurrence('12:30', 'Mars/Crater', Date.now(), 'next')).toThrow();
  });

  it('defaults new bots to deepseek-v4-pro failover and persists explicit null opt-out', () => {
    const repo = open();
    const created = newBot(repo, 'Failover Bot');
    expect(created.fallbackModel).toBe('deepseek-v4-pro');

    repo.execute({
      commandId: randomUUID(),
      expectedRevision: created.revision,
      fallbackModel: null,
      id: created.id,
      instructions: created.instructions,
      model: created.model,
      name: created.name,
      type: 'saveBot',
    });
    const reopened = open();
    expect(reopened.getBot(created.id)?.fallbackModel).toBeNull();
  });
});
