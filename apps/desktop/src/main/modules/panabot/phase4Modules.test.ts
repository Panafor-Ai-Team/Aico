import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PanabotScope } from '~common/panabot/contracts';

import { fetchImapInbox, fetchImapMessage } from './email/imapSmtp';
import { PanabotInstallation } from './installation';
import { PanabotLocalApi } from './localApi';
import type { ModelMessage, PanabotManagedModel } from './managedModel';
import { PanabotRepository } from './repository';
import { PanabotRuntime } from './runtime';
import { readCommand } from './validation';

vi.mock('electron', () => ({
  safeStorage: {
    decryptString: (buf: Buffer) => buf.toString('utf8').replace(/^enc:/u, ''),
    encryptString: (str: string) => Buffer.from(`enc:${str}`, 'utf8'),
    getSelectedStorageBackend: () => 'gnome_libsecret',
    isEncryptionAvailable: () => true,
  },
}));

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'panabot-p4-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { force: true, recursive: true });
  }
});

describe('Phase 4: Extended schedules, failed retry, event webhooks, workflow graph & IMAP', () => {
  it('supports extended interval/cron schedules with deduplicated claimDueRoutines', () => {
    const dir = makeTempDir();
    const repo = new PanabotRepository(dir, { organizationId: null, ownerKey: 'a'.repeat(64) });
    try {
      const botSnap = repo.execute(
        readCommand({
          commandId: '11111111-1111-4111-8111-111111111111',
          instructions: 'Ops bot',
          model: 'openai/gpt-4o',
          name: 'Ops',
          type: 'saveBot',
        }),
      );
      const botId = botSnap.bots[0]!.id;

      const schedSnap = repo.execute(
        readCommand({
          botId,
          commandId: '22222222-2222-4222-8222-222222222222',
          enabled: true,
          name: 'Every 15m check',
          prompt: 'Check uptime',
          scheduleRule: { everyMinutes: 15, kind: 'interval' },
          time: '09:00',
          timezone: 'UTC',
          type: 'saveRoutine',
        }),
      );
      const routine = schedSnap.routines[0]!;
      expect(routine.scheduleRule).toEqual({ everyMinutes: 15, kind: 'interval' });

      // Not due yet
      expect(repo.claimDueRoutines(routine.nextAt - 1000)).toBe(0);
      // Fires once when due
      expect(repo.claimDueRoutines(routine.nextAt + 1000)).toBe(1);
      // Does NOT double-fire in the same interval
      expect(repo.claimDueRoutines(routine.nextAt + 2000)).toBe(0);
      expect(repo.snapshot().runs).toHaveLength(1);
    } finally {
      repo.close();
    }
  });

  it('allows retrying a failed run by creating a single replacement run', () => {
    const dir = makeTempDir();
    const repo = new PanabotRepository(dir, { organizationId: null, ownerKey: 'b'.repeat(64) });
    try {
      const botId = repo.execute(
        readCommand({
          commandId: '11111111-1111-4111-8111-111111111112',
          instructions: 'Helper',
          model: 'openai/gpt-4o',
          name: 'Helper',
          type: 'saveBot',
        }),
      ).bots[0]!.id;
      const runId = repo.execute(
        readCommand({
          botId,
          commandId: '22222222-2222-4222-8222-222222222223',
          prompt: 'Run task',
          type: 'startRun',
        }),
      ).runs[0]!.id;
      repo.nextQueuedRun();
      repo.transitionRun(runId, 'failed', { reason: 'PANABOT_MODEL_DENIED' });

      const afterRetry = repo.execute(
        readCommand({
          commandId: '33333333-3333-4333-8333-333333333334',
          expectedStatus: 'failed',
          id: runId,
          type: 'retryRun',
        }),
      );
      expect(afterRetry.runs).toHaveLength(2);
      const replacement = afterRetry.runs.find((r) => r.id !== runId);
      expect(replacement?.status).toBe('queued');
    } finally {
      repo.close();
    }
  });

  it('ingests authenticated POST /v1/events/:provider and wakes matching EventWaitStore listeners', async () => {
    const dir = makeTempDir();
    const repo = new PanabotRepository(dir, { organizationId: null, ownerKey: 'c'.repeat(64) });
    const startedRuns: Array<{ botId: string; prompt: string }> = [];
    const api = new PanabotLocalApi({
      getRun: async () => null,
      ingestEvent: async (provider, payloadText) => {
        const matched = repo.eventWaits.matchAndResolve(provider, payloadText);
        const runIds: string[] = [];
        for (const wait of matched) {
          startedRuns.push({ botId: wait.botId, prompt: payloadText });
          runIds.push(`run-${wait.id}`);
        }
        return { matched: matched.length, runIds };
      },
      listBots: async () => [],
      startRun: async () => ({ id: 'run-1' }),
    });
    const { port, token } = await api.start(0);
    try {
      const wait = repo.eventWaits.register('bot-deploy', 'webhook', { repo: 'panachat' }, 'run-0');

      // Rejects missing auth
      const unauth = await fetch(`http://127.0.0.1:${port}/v1/events/webhook`, {
        body: JSON.stringify({ repo: 'panachat' }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      });
      expect(unauth.status).toBe(401);

      // Rejects unknown provider
      const badProv = await fetch(`http://127.0.0.1:${port}/v1/events/invalid_provider`, {
        body: JSON.stringify({ repo: 'panachat' }),
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        method: 'POST',
      });
      expect(badProv.status).toBe(404);

      // Resolves matching wait and triggers bot
      const ok = await fetch(`http://127.0.0.1:${port}/v1/events/webhook`, {
        body: JSON.stringify({ repo: 'panachat', status: 'green' }),
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        method: 'POST',
      });
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { matched: number; runIds: string[] };
      expect(body.matched).toBe(1);
      expect(body.runIds).toEqual([`run-${wait.id}`]);
      expect(repo.eventWaits.listWaiting('webhook')).toHaveLength(0);
      expect(startedRuns).toHaveLength(1);
    } finally {
      await api.stop();
      repo.close();
    }
  });

  it('executes a DAG workflow graph with branching, parallel nodes, and dashboard delivery', async () => {
    const dir = makeTempDir();
    const scope: PanabotScope = { organizationId: null, ownerKey: 'd'.repeat(64) };
    const fakeModel = {
      authorize: async () => {},
      billingUsage: async () => [],
      complete: vi.fn(async (_scope, _modelId, messages, _signal, opts) => {
        opts?.beforeSend?.();
        const prompt = messages.findLast((m: ModelMessage) => m.role === 'user')?.content ?? '';
        if (prompt.includes('triage'))
          return { calls: [], finishReason: 'stop', text: 'DECISION: GO' };
        if (prompt.includes('branchA'))
          return { calls: [], finishReason: 'stop', text: 'Result-A' };
        if (prompt.includes('branchB'))
          return { calls: [], finishReason: 'stop', text: 'Result-B' };
        return { calls: [], finishReason: 'stop', text: 'OK' };
      }),
      identity: async () => ({ ownerKey: scope.ownerKey, server: 'https://a.test', subject: 'u1' }),
      invalidate: () => {},
      listConnectedConnectors: async () => [],
      models: async () => [{ id: 'openai/gpt-4o', label: 'GPT-4o', provider: 'openai' }],
    } as unknown as PanabotManagedModel;

    const inst = new PanabotInstallation(dir);
    inst.setConsent(true);
    const runtime = new PanabotRuntime(inst, fakeModel, dir);
    try {
      const s1 = await runtime.send(scope, {
        commandId: '11111111-1111-4111-8111-111111111121',
        instructions: 'Triage',
        model: 'openai/gpt-4o',
        name: 'Lead',
        type: 'saveBot',
      });
      const botA = s1.bots[0]!.id;
      const s2 = await runtime.send(scope, {
        commandId: '11111111-1111-4111-8111-111111111122',
        instructions: 'Worker',
        model: 'openai/gpt-4o',
        name: 'Worker',
        type: 'saveBot',
      });
      const botB = s2.bots.find((b) => b.id !== botA)!.id;

      const wfSnap = await runtime.send(scope, {
        commandId: '22222222-2222-4222-8222-222222222229',
        graph: {
          entryNodeId: 'n1',
          id: 'wf-dag-1',
          name: 'Release DAG',
          nodes: [
            {
              botId: botA,
              id: 'n1',
              instruction: 'triage {{input}}',
              kind: 'agent',
              label: 'Triage',
              next: ['b1'],
            },
            {
              branch: {
                falseNext: ['skip_node'],
                operator: 'includes',
                sourceNodeId: 'n1',
                trueNext: ['p1'],
                value: 'GO',
              },
              id: 'b1',
              kind: 'branch',
              label: 'Check GO',
            },
            { botId: botB, id: 'skip_node', instruction: 'never', kind: 'agent', label: 'Skip' },
            { id: 'p1', kind: 'parallel', label: 'Fanout', next: ['pa', 'pb'] },
            {
              botId: botA,
              id: 'pa',
              instruction: 'branchA',
              kind: 'agent',
              label: 'Branch A',
              next: ['del'],
            },
            { botId: botB, id: 'pb', instruction: 'branchB', kind: 'agent', label: 'Branch B' },
            {
              deliver: { destination: 'dashboard', target: 'Release Summary' },
              id: 'del',
              kind: 'deliver',
              label: 'Save Card',
            },
          ],
        },
        name: 'Release DAG',
        steps: [{ botId: botA, instruction: 'triage' }],
        type: 'saveWorkflow',
      });
      const wfId = wfSnap.workflows[0]!.id;
      const result = await runtime.runWorkflowGraph(scope, wfId, 'v1.0.6');
      expect(result.status).toBe('succeeded');
      expect(result.outputs.n1).toBe('DECISION: GO');
      expect(result.outputs.pa).toBe('Result-A');
      expect(result.outputs.pb).toBe('Result-B');
      expect(result.skippedNodes).toContain('skip_node');

      const cards = await runtime.withWorkspace(scope, ({ repo }) => repo.richOutputs.listCards());
      expect(cards.some((c) => c.title === 'Release Summary')).toBe(true);
    } finally {
      runtime.close();
    }
  });

  it('reads INBOX via mock IMAP server and triggers pollEmailRules once per UID', async () => {
    const server = createServer((socket) => {
      socket.write('* OK Mock IMAP4rev1 ready\r\n');
      let buf = '';
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        while (buf.includes('\r\n')) {
          const idx = buf.indexOf('\r\n');
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const tag = line.split(' ', 1)[0]!;
          if (line.includes('LOGIN')) socket.write(`${tag} OK LOGIN completed\r\n`);
          else if (line.includes('SELECT INBOX'))
            socket.write(`* 2 EXISTS\r\n${tag} OK SELECT\r\n`);
          else if (line.includes('UID SEARCH ALL'))
            socket.write(`* SEARCH 101 102\r\n${tag} OK SEARCH\r\n`);
          else if (line.includes('UID FETCH 102') && line.includes('TEXT')) {
            socket.write(
              `* 2 FETCH (UID 102 BODY[HEADER.FIELDS (FROM SUBJECT DATE)] {62}\r\nFrom: boss@acme.com\r\nSubject: Monthly Invoice\r\nDate: Today\r\n\r\n BODY[TEXT] {14}\r\nPlease pay now\r\n)\r\n${tag} OK FETCH\r\n`,
            );
          } else if (line.includes('UID FETCH 102')) {
            socket.write(
              `* 2 FETCH (UID 102 BODY[HEADER.FIELDS (FROM SUBJECT DATE)] {62}\r\nFrom: boss@acme.com\r\nSubject: Monthly Invoice\r\nDate: Today\r\n\r\n)\r\n${tag} OK FETCH\r\n`,
            );
          } else if (line.includes('UID FETCH 101')) {
            socket.write(
              `* 1 FETCH (UID 101 BODY[HEADER.FIELDS (FROM SUBJECT DATE)] {56}\r\nFrom: news@site.com\r\nSubject: Newsletter\r\nDate: Yesterday\r\n\r\n)\r\n${tag} OK FETCH\r\n`,
            );
          } else if (line.includes('LOGOUT')) {
            socket.write(`* BYE\r\n${tag} OK LOGOUT\r\n`);
          }
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const dir = makeTempDir();
    const scope: PanabotScope = { organizationId: null, ownerKey: 'e'.repeat(64) };
    const fakeModel = {
      authorize: async () => {},
      billingUsage: async () => [],
      complete: vi.fn(async (_s, _m, _msgs, _sig, opts) => {
        opts?.beforeSend?.();
        return { calls: [], finishReason: 'stop', text: 'Handled invoice' };
      }),
      identity: async () => ({ ownerKey: scope.ownerKey, server: 'https://a.test', subject: 'u1' }),
      invalidate: () => {},
      listConnectedConnectors: async () => [],
      models: async () => [{ id: 'openai/gpt-4o', label: 'GPT-4o', provider: 'openai' }],
    } as unknown as PanabotManagedModel;

    const inst = new PanabotInstallation(dir);
    inst.setConsent(true);
    const runtime = new PanabotRuntime(inst, fakeModel, dir);
    try {
      const inbox = await fetchImapInbox({
        host: '127.0.0.1',
        limit: 5,
        password: 'secret',
        port,
        tls: false,
        username: 'me@acme.com',
      });
      expect(inbox).toHaveLength(2);
      expect(inbox[0]!.uid).toBe('102');
      expect(inbox[0]!.subject).toBe('Monthly Invoice');

      const full = await fetchImapMessage({
        host: '127.0.0.1',
        password: 'secret',
        port,
        tls: false,
        uid: '102',
        username: 'me@acme.com',
      });
      expect(full?.body).toContain('Please pay now');

      // Test pollEmailRules deduplication via lastSeenUid
      const botId = (
        await runtime.send(scope, {
          commandId: '11111111-1111-4111-8111-111111111131',
          instructions: 'Finance',
          model: 'openai/gpt-4o',
          name: 'Finance',
          type: 'saveBot',
        })
      ).bots[0]!.id;

      await runtime.withWorkspace(scope, async ({ directory, repo }) => {
        const { safeStorage } = await import('electron');
        const { IntegrationVault } = await import('./integrations/vault');
        const vault = new IntegrationVault(directory, safeStorage);
        vault.put('email-acct', 'secret');
        const acc = repo.email.upsertAccount({
          address: 'me@acme.com',
          config: {
            imapHost: '127.0.0.1',
            imapPort: port,
            passwordCipher: 'vault:email-acct',
            smtpHost: '127.0.0.1',
            smtpPort: 465,
            tls: false,
            username: 'me@acme.com',
          },
          label: 'Finance',
        });
        repo.email.saveRule({
          accountId: acc.id,
          action: { botId, type: 'forward_to_agent' },
          condition: { subjectIncludes: 'Invoice' },
          enabled: true,
          name: 'Invoice Router',
        });
      });

      const poll1 = await runtime.pollEmailRules(scope, async (opts) =>
        fetchImapInbox({ ...opts, tls: false }),
      );
      expect(poll1).toEqual({ checkedAccounts: 1, triggeredRuns: 1 });

      // Second poll must NOT re-trigger UID 102
      const poll2 = await runtime.pollEmailRules(scope, async (opts) =>
        fetchImapInbox({ ...opts, tls: false }),
      );
      expect(poll2).toEqual({ checkedAccounts: 1, triggeredRuns: 0 });
    } finally {
      runtime.close();
      server.close();
    }
  });
});
