import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PanabotScope } from '~common/panabot/contracts';

import { PanabotInstallation } from './installation';
import type { ModelMessage, PanabotManagedModel } from './managedModel';
import { PanabotRuntime } from './runtime';

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'panabot-p2-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { force: true, recursive: true });
  }
});

describe('Phase 2: Checkpoints across restart, streaming after tools & per-bot concurrency', () => {
  it('preserves tool history and staged files across ask_user_form pause, full app restart, and resume', async () => {
    const dir = makeTempDir();
    const scope: PanabotScope = { organizationId: null, ownerKey: 'a'.repeat(64) };
    const capturedTurns: ModelMessage[][] = [];
    let turnCall = 0;

    const makeModel = () =>
      ({
        authorize: async () => {},
        billingUsage: async () => [],
        complete: vi.fn(async (_scope, _modelId, messages, _signal, opts) => {
          turnCall++;
          capturedTurns.push(structuredClone(messages));
          opts?.beforeSend?.();
          if (turnCall === 1) {
            return {
              calls: [
                {
                  function: {
                    arguments: JSON.stringify({ content: 'Draft v1 content', name: 'report.md' }),
                    name: 'create_text_file',
                  },
                  id: 'call_file_1',
                  type: 'function',
                },
                {
                  function: {
                    arguments: JSON.stringify({
                      fields: [{ label: 'Target', name: 'target', required: true, type: 'text' }],
                      title: 'Choose target',
                    }),
                    name: 'ask_user_form',
                  },
                  id: 'call_form_1',
                  type: 'function',
                },
                {
                  function: {
                    arguments: JSON.stringify({ content: 'Should be skipped', name: 'extra.md' }),
                    name: 'create_text_file',
                  },
                  id: 'call_trailing_1',
                  type: 'function',
                },
              ],
              finishReason: 'tool_calls',
              text: '',
            };
          }
          return {
            calls: [],
            finishReason: 'stop',
            text: 'Finalized for Production',
          };
        }),
        identity: async () => ({
          ownerKey: scope.ownerKey,
          server: 'https://a.test',
          subject: 'u1',
        }),
        invalidate: () => {},
        listConnectedConnectors: async () => [],
        models: async () => [{ id: 'openai/gpt-4o', label: 'GPT-4o', provider: 'openai' }],
      }) as unknown as PanabotManagedModel;

    // Session 1: start run, stage file, pause on ask_user_form
    const inst1 = new PanabotInstallation(dir);
    inst1.setConsent(true);
    const runtime1 = new PanabotRuntime(inst1, makeModel(), dir);
    let runId: string;
    try {
      const snap = await runtime1.send(scope, {
        commandId: '11111111-1111-4111-8111-111111111111',
        instructions: 'Help user',
        model: 'openai/gpt-4o',
        name: 'Writer',
        type: 'saveBot',
      });
      const botId = snap.bots[0]!.id;
      const runSnap = await runtime1.send(scope, {
        botId,
        commandId: '22222222-2222-4222-8222-222222222222',
        prompt: 'Write report',
        type: 'startRun',
      });
      runId = runSnap.runs[0]!.id;

      await vi.waitFor(async () => {
        const s = await runtime1.withWorkspace(scope, ({ repo }) => repo.snapshot());
        expect(s.runs[0]?.status).toBe('waiting_user');
      });
    } finally {
      runtime1.close();
    }

    // Session 2: full restart on same SQLite directory, answer form, verify restored context & staged file
    const inst2 = new PanabotInstallation(dir);
    const runtime2 = new PanabotRuntime(inst2, makeModel(), dir);
    try {
      await runtime2.send(scope, {
        answer: JSON.stringify({ target: 'Production' }),
        commandId: '33333333-3333-4333-8333-333333333333',
        id: runId,
        type: 'answerRun',
      });

      await vi.waitFor(async () => {
        const s = await runtime2.withWorkspace(scope, ({ repo }) => repo.snapshot());
        expect(s.runs[0]?.status).toBe('succeeded');
        expect(s.artifacts.some((a) => a.name === 'report.md')).toBe(true);
        expect(s.artifacts.some((a) => a.name === 'extra.md')).toBe(false);
      });

      // Verify strict tool_calls <-> tool pairing on resumed turn
      expect(capturedTurns).toHaveLength(2);
      const resumedMessages = capturedTurns[1]!;
      const toolResults = resumedMessages.filter((m) => m.role === 'tool');
      expect(toolResults.map((m) => m.tool_call_id)).toEqual([
        'call_file_1',
        'call_form_1',
        'call_trailing_1',
      ]);
      expect(JSON.parse(toolResults[2]!.content)).toEqual({
        status: 'skipped_pending_user_input',
      });
      expect(resumedMessages.at(-1)).toEqual({
        content: JSON.stringify({ target: 'Production' }),
        role: 'user',
      });
    } finally {
      runtime2.close();
    }
  });

  it('streams final answer live after a silent tool turn (no Turn 0 preamble)', async () => {
    const dir = makeTempDir();
    const scope: PanabotScope = { organizationId: null, ownerKey: 'owner-stream' };
    let call = 0;
    let releaseFinalTurn!: () => void;
    const holdFinalTurn = new Promise<void>((r) => {
      releaseFinalTurn = r;
    });

    const fakeModel = {
      authorize: async () => {},
      billingUsage: async () => [],
      complete: vi.fn(async (_scope, _modelId, _messages, _signal, opts) => {
        call++;
        opts?.beforeSend?.();
        if (call === 1) {
          return {
            calls: [
              {
                function: {
                  arguments: JSON.stringify({ content: 'hello', name: 'a.txt' }),
                  name: 'create_text_file',
                },
                id: 'c1',
                type: 'function',
              },
            ],
            finishReason: 'tool_calls',
            text: '',
          };
        }
        opts?.onText?.('سلام! پاسخ در حال استریم...');
        await holdFinalTurn;
        return { calls: [], finishReason: 'stop', text: 'سلام! پاسخ کامل شد.' };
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
      const snap = await runtime.send(scope, {
        commandId: '44444444-4444-4444-8444-444444444444',
        instructions: 'Stream test',
        model: 'openai/gpt-4o',
        name: 'Streamer',
        type: 'saveBot',
      });
      const botId = snap.bots[0]!.id;
      await runtime.send(scope, {
        botId,
        commandId: '55555555-5555-4555-8555-555555555555',
        prompt: 'Go',
        type: 'startRun',
      });

      await vi.waitFor(() => {
        expect(runtime.liveProgress(scope, botId)?.text).toBe('سلام! پاسخ در حال استریم...');
      });
      releaseFinalTurn();
      await vi.waitFor(async () => {
        const s = await runtime.withWorkspace(scope, ({ repo }) => repo.snapshot());
        expect(s.runs[0]?.status).toBe('succeeded');
      });
    } finally {
      runtime.close();
    }
  });

  it('runs two different bots concurrently while preserving strict FIFO within the same bot', async () => {
    const dir = makeTempDir();
    const scope: PanabotScope = { organizationId: null, ownerKey: 'owner-conc' };
    let releaseBotA1!: () => void;
    const holdBotA1 = new Promise<void>((r) => {
      releaseBotA1 = r;
    });
    const order: string[] = [];

    const fakeModel = {
      authorize: async () => {},
      billingUsage: async () => [],
      complete: vi.fn(async (_scope, _modelId, messages, _signal, opts) => {
        opts?.beforeSend?.();
        const prompt = messages.findLast((m: ModelMessage) => m.role === 'user')?.content ?? '';
        order.push(`start:${prompt}`);
        if (prompt === 'A1') {
          opts?.onText?.('A1 working...');
          await holdBotA1;
        }
        order.push(`end:${prompt}`);
        return { calls: [], finishReason: 'stop', text: `Done:${prompt}` };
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
        commandId: '66666666-6666-4666-8666-666666666661',
        instructions: 'Bot A',
        model: 'openai/gpt-4o',
        name: 'BotA',
        type: 'saveBot',
      });
      const botA = s1.bots[0]!.id;
      const s2 = await runtime.send(scope, {
        commandId: '66666666-6666-4666-8666-666666666662',
        instructions: 'Bot B',
        model: 'openai/gpt-4o',
        name: 'BotB',
        type: 'saveBot',
      });
      const botB = s2.bots.find((b) => b.id !== botA)!.id;

      // Enqueue A1 (slow), A2 (must wait for A1), and B1 (must finish WHILE A1 is still running!)
      await runtime.send(scope, {
        botId: botA,
        commandId: '77777777-7777-4777-8777-777777777771',
        prompt: 'A1',
        type: 'startRun',
      });
      await runtime.send(scope, {
        botId: botA,
        commandId: '77777777-7777-4777-8777-777777777772',
        prompt: 'A2',
        type: 'startRun',
      });
      await runtime.send(scope, {
        botId: botB,
        commandId: '77777777-7777-4777-8777-777777777773',
        prompt: 'B1',
        type: 'startRun',
      });

      // B1 finishes completely while A1 is still blocked, and A2 has NOT started yet!
      await vi.waitFor(() => {
        expect(order).toContain('end:B1');
      });
      expect(order).not.toContain('start:A2');
      expect(runtime.liveProgress(scope, botA)?.text).toBe('A1 working...');

      releaseBotA1();
      await vi.waitFor(() => {
        expect(order).toContain('end:A2');
      });
      expect(order.indexOf('end:A1')).toBeLessThan(order.indexOf('start:A2'));
    } finally {
      runtime.close();
    }
  });
});
