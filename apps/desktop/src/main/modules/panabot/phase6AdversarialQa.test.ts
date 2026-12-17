import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PanabotScope } from '~common/panabot/contracts';

import { PanabotInstallation } from './installation';
import type { ModelMessage, PanabotManagedModel } from './managedModel';
import { PanabotRepository } from './repository';
import { PanabotRuntime } from './runtime';
import { readCommand } from './validation';

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'panabot-qa6-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { force: true, recursive: true });
  }
});

describe('Phase 6: Final Adversarial QA, Security & Stress Verification', () => {
  it('blocks SSRF targets on workflow webhook delivery (loopback, metadata IP, credentials, non-HTTPS)', async () => {
    const dir = makeTempDir();
    const scope: PanabotScope = { organizationId: null, ownerKey: 'f'.repeat(64) };
    const fakeModel = {
      authorize: async () => {},
      billingUsage: async () => [],
      complete: vi.fn(async (_s, _m, _msgs, _sig, opts) => {
        opts?.beforeSend?.();
        return { calls: [], finishReason: 'stop', text: 'payload' };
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
      const botId = (
        await runtime.send(scope, {
          commandId: '11111111-1111-4111-8111-111111111191',
          instructions: 'Test',
          model: 'openai/gpt-4o',
          name: 'SecBot',
          type: 'saveBot',
        })
      ).bots[0]!.id;

      const blockedTargets = [
        'http://127.0.0.1:8080/steal',
        'https://169.254.169.254/latest/meta-data/',
        'https://localhost/internal',
        'https://10.0.0.1/admin',
        'https://user:pass@public.example.com/hook',
      ];
      for (const [idx, target] of blockedTargets.entries()) {
        const wf = await runtime.send(scope, {
          commandId: `22222222-2222-4222-8222-22222222229${idx}`,
          graph: {
            entryNodeId: 'a1',
            id: `wf-ssrf-${idx}`,
            name: `SSRF ${idx}`,
            nodes: [
              { botId, id: 'a1', instruction: 'gen', kind: 'agent', label: 'Gen', next: ['d1'] },
              {
                deliver: { destination: 'webhook', target },
                id: 'd1',
                kind: 'deliver',
                label: 'Hook',
              },
            ],
          },
          name: `SSRF ${idx}`,
          steps: [{ botId, instruction: 'gen' }],
          type: 'saveWorkflow',
        });
        const wfId = wf.workflows.find((w) => w.name === `SSRF ${idx}`)!.id;
        await expect(runtime.runWorkflowGraph(scope, wfId, 'go')).rejects.toThrow(
          'PANABOT_BROWSER_URL',
        );
      }
    } finally {
      runtime.close();
    }
  });

  it('QA B04: unsupported deliver destinations fail loudly instead of reporting delivered', async () => {
    const dir = makeTempDir();
    const scope: PanabotScope = { organizationId: null, ownerKey: 'f'.repeat(64) };
    const fakeModel = {
      authorize: async () => {},
      billingUsage: async () => [],
      complete: vi.fn(async (_s, _m, _msgs, _sig, opts) => {
        opts?.beforeSend?.();
        return { calls: [], finishReason: 'stop', text: 'payload' };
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
      const botId = (
        await runtime.send(scope, {
          commandId: '11111111-1111-4111-8111-411111111191',
          instructions: 'Test',
          model: 'openai/gpt-4o',
          name: 'DeliverBot',
          type: 'saveBot',
        })
      ).bots[0]!.id;

      let wfSeq = 0;
      const saveAndRun = async (
        name: string,
        destination: 'dashboard' | 'email' | 'slack' | 'webhook',
      ) => {
        wfSeq += 1;
        const wf = await runtime.send(scope, {
          commandId: `22222222-2222-4222-8222-22222222229${wfSeq}`,
          graph: {
            entryNodeId: 'a1',
            id: `wf-${name}`,
            name,
            nodes: [
              { botId, id: 'a1', instruction: 'gen', kind: 'agent', label: 'Gen', next: ['d1'] },
              { deliver: { destination }, id: 'd1', kind: 'deliver', label: 'Deliver' },
            ],
          },
          name,
          steps: [{ botId, instruction: 'gen' }],
          type: 'saveWorkflow',
        });
        const wfId = wf.workflows.find((w) => w.name === name)!.id;
        return runtime.runWorkflowGraph(scope, wfId, 'go');
      };

      // Previously these returned `delivered:email` without sending anything.
      await expect(saveAndRun('MailDest', 'email')).rejects.toThrow(
        'PANABOT_DELIVERY_UNSUPPORTED:email',
      );
      await expect(saveAndRun('SlackDest', 'slack')).rejects.toThrow(
        'PANABOT_DELIVERY_UNSUPPORTED:slack',
      );
      await expect(saveAndRun('HookDest', 'webhook')).rejects.toThrow(
        'PANABOT_DELIVERY_FAILED:webhook:missing_target',
      );

      const ok = await saveAndRun('DashDest', 'dashboard');
      expect(ok.status).toBe('succeeded');
      expect(ok.outputs.d1).toBe('delivered:dashboard');
    } finally {
      runtime.close();
    }
  });

  it('rejects cyclic workflow graphs on saveWorkflow', () => {
    const dir = makeTempDir();
    const repo = new PanabotRepository(dir, { organizationId: null, ownerKey: 'e'.repeat(64) });
    try {
      const botId = repo.execute(
        readCommand({
          commandId: '11111111-1111-4111-8111-111111111181',
          instructions: 'Cycle',
          model: 'openai/gpt-4o',
          name: 'Cycler',
          type: 'saveBot',
        }),
      ).bots[0]!.id;

      expect(() =>
        repo.execute(
          readCommand({
            commandId: '22222222-2222-4222-8222-222222222282',
            graph: {
              entryNodeId: 'n1',
              id: 'wf-cycle',
              name: 'Cycle',
              nodes: [
                { botId, id: 'n1', instruction: 'a', kind: 'agent', label: 'N1', next: ['n2'] },
                { botId, id: 'n2', instruction: 'b', kind: 'agent', label: 'N2', next: ['n1'] },
              ],
            },
            name: 'Cycle',
            steps: [{ botId, instruction: 'a' }],
            type: 'saveWorkflow',
          }),
        ),
      ).toThrow('PANABOT_WORKFLOW_CYCLE');
    } finally {
      repo.close();
    }
  });

  it('preserves extended interval schedule rules across pauseRevokedWork', () => {
    const dir = makeTempDir();
    const repo = new PanabotRepository(dir, { organizationId: null, ownerKey: 'd'.repeat(64) });
    try {
      const botId = repo.execute(
        readCommand({
          commandId: '11111111-1111-4111-8111-111111111171',
          instructions: 'Sched',
          model: 'openai/gpt-4o',
          name: 'SchedBot',
          type: 'saveBot',
        }),
      ).bots[0]!.id;
      const snap = repo.execute(
        readCommand({
          botId,
          commandId: '22222222-2222-4222-8222-222222222272',
          enabled: true,
          name: 'Every 5 min',
          prompt: 'ping',
          scheduleRule: { everyMinutes: 5, kind: 'interval' },
          time: '09:00',
          timezone: 'UTC',
          type: 'saveRoutine',
        }),
      );
      const grantedAt = snap.routines[0]!.nextAt + 60_000;
      repo.pauseRevokedWork(grantedAt);
      const updated = repo.getRoutine(snap.routines[0]!.id)!;
      // Must be grantedAt + 5 minutes (300_000ms), NOT next day's 09:00 UTC!
      expect(updated.nextAt).toBe(grantedAt + 5 * 60_000);
    } finally {
      repo.close();
    }
  });

  it('handles 4 concurrent bots interrupted mid-flight by Kill Switch and cleanly reopens workspace', async () => {
    const dir = makeTempDir();
    const scope: PanabotScope = { organizationId: null, ownerKey: 'c'.repeat(64) };
    let started = 0;

    const fakeModel = {
      authorize: async () => {},
      billingUsage: async () => [],
      complete: vi.fn(async (_s, _m, _msgs, signal, opts) => {
        opts?.beforeSend?.();
        started++;
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
        });
        return { calls: [], finishReason: 'stop', text: 'never' };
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
      const botIds: string[] = [];
      for (let i = 0; i < 4; i++) {
        const snap = await runtime.send(scope, {
          commandId: `11111111-1111-4111-8111-11111111116${i}`,
          instructions: `Bot ${i}`,
          model: 'openai/gpt-4o',
          name: `Bot ${i}`,
          type: 'saveBot',
        });
        botIds.push(snap.bots.find((b) => b.name === `Bot ${i}`)!.id);
      }

      for (const [i, botId] of botIds.entries()) {
        await runtime.send(scope, {
          botId,
          commandId: `22222222-2222-4222-8222-22222222226${i}`,
          prompt: `Work ${i}`,
          type: 'startRun',
        });
      }

      await vi.waitFor(() => expect(started).toBe(4));

      // Trigger Kill Switch across all 4 active bots simultaneously
      runtime.abortScope(scope, 'PANABOT_KILLED');

      // Reopen workspace immediately (simulating StudioView refresh after killAll)
      const after = await runtime.withWorkspace(scope, ({ repo }) => repo.snapshot());
      expect(after.runs).toHaveLength(4);
      expect(
        after.runs.every((r) => r.status === 'needs_review' && r.reason === 'PANABOT_KILLED'),
      ).toBe(true);
    } finally {
      runtime.close();
    }
  });

  it('clears persisted run checkpoints when a waiting_user run is cancelled and records group user messages', async () => {
    const dir = makeTempDir();
    const scope: PanabotScope = { organizationId: null, ownerKey: 'b'.repeat(64) };
    const fakeModel = {
      authorize: async () => {},
      billingUsage: async () => [],
      complete: vi.fn(async (_s, _m, messages: ModelMessage[], _sig, opts) => {
        opts?.beforeSend?.();
        const prompt = messages.findLast((m) => m.role === 'user')?.content ?? '';
        if (prompt === 'Ask me') {
          return {
            calls: [
              {
                function: {
                  arguments: JSON.stringify({ question: 'Continue?' }),
                  name: 'ask_user',
                },
                id: 'ask-1',
                type: 'function',
              },
            ],
            finishReason: 'tool_calls',
            text: '',
          };
        }
        return { calls: [], finishReason: 'stop', text: 'Group reply' };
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
      const botId = (
        await runtime.send(scope, {
          commandId: '11111111-1111-4111-8111-111111111151',
          instructions: 'Helper',
          model: 'openai/gpt-4o',
          name: 'Bot1',
          type: 'saveBot',
        })
      ).bots[0]!.id;

      // 1. Verify checkpoint exists on waiting_user and is cleaned up on cancelRun
      const askRunId = (
        await runtime.send(scope, {
          botId,
          commandId: '22222222-2222-4222-8222-222222222252',
          prompt: 'Ask me',
          type: 'startRun',
        })
      ).runs[0]!.id;

      await vi.waitFor(async () => {
        const s = await runtime.withWorkspace(scope, ({ repo }) => ({
          ckpt: repo.loadRunCheckpoint(askRunId),
          run: repo.getRun(askRunId),
        }));
        expect(s.run?.status).toBe('waiting_user');
        expect(s.ckpt).not.toBeNull();
      });

      await runtime.send(scope, {
        commandId: '33333333-3333-4333-8333-333333333353',
        id: askRunId,
        type: 'cancelRun',
      });
      const afterCancel = await runtime.withWorkspace(scope, ({ repo }) =>
        repo.loadRunCheckpoint(askRunId),
      );
      expect(afterCancel).toBeNull();

      // 2. Verify Group Chat atomically logs user message + agent response to channel_messages
      const groupId = (
        await runtime.send(scope, {
          botIds: [botId],
          commandId: '44444444-4444-4444-8444-444444444454',
          name: 'Team Alpha',
          type: 'saveGroup',
        })
      ).groups[0]!.id;

      await runtime.send(scope, {
        botId,
        commandId: '55555555-5555-4555-8555-555555555555',
        groupId,
        prompt: 'Team standup',
        type: 'startRun',
      });

      await vi.waitFor(async () => {
        const msgs = await runtime.withWorkspace(scope, ({ repo }) =>
          repo.collaboration.listChannelMessages(groupId),
        );
        expect(msgs.some((m) => m.senderKind === 'user' && m.content === 'Team standup')).toBe(
          true,
        );
        expect(msgs.some((m) => m.senderKind === 'agent' && m.content === 'Group reply')).toBe(
          true,
        );
      });
    } finally {
      runtime.close();
    }
  });
});
