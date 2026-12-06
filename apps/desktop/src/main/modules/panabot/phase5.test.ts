import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { deliverChannelReply } from './events/eventBridge';
import { PanabotLocalApi } from './localApi';
import { PanabotRepository } from './repository';
import { exportRoutinesToIcs, nextExtendedOccurrence } from './repositorySchedule';
import {
  executeWorkflowGraph,
  linearToWorkflowGraph,
  validateWorkflowGraph,
  type WorkflowGraph,
} from './workflows/graphEngine';

let root: string;
const scope = { organizationId: null, ownerKey: 'phase5-owner' };

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'panabot-phase5-'));
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

describe('Phase 5: DAG workflows, cron/ICS schedules, local API, and two-way event hooks', () => {
  it('executes a DAG workflow with branching, parallel execution, editable human approval gate, and delivery', async () => {
    const graph: WorkflowGraph = {
      entryNodeId: 'triage',
      id: 'wf-1',
      name: 'Issue Triage DAG',
      nodes: [
        {
          botId: 'bot-a',
          id: 'triage',
          instruction: 'Classify: {{input}}',
          kind: 'agent',
          label: 'Triage',
          next: ['check'],
        },
        {
          branch: {
            falseNext: ['archive'],
            operator: 'includes',
            sourceNodeId: 'triage',
            trueNext: ['split'],
            value: 'urgent',
          },
          id: 'check',
          kind: 'branch',
          label: 'Is Urgent?',
        },
        { id: 'split', kind: 'parallel', label: 'Parallel Draft', next: ['draft', 'qa'] },
        {
          botId: 'bot-b',
          id: 'draft',
          instruction: 'Draft reply',
          kind: 'agent',
          label: 'Draft',
          next: ['approve'],
        },
        { botId: 'bot-c', id: 'qa', instruction: 'Check logs', kind: 'agent', label: 'QA' },
        { id: 'approve', kind: 'human_approval', label: 'Review Draft', next: ['send'] },
        {
          deliver: { destination: 'slack', target: '#ops' },
          id: 'send',
          kind: 'deliver',
          label: 'Post Slack',
        },
        { botId: 'bot-a', id: 'archive', instruction: 'Archive', kind: 'agent', label: 'Archive' },
      ],
    };

    const delivered: Array<{ content: string; destination: string }> = [];
    const res = await executeWorkflowGraph(
      graph,
      'Production crash',
      {
        approveHumanGate: async ({ draft }) => ({
          approved: true,
          editedDraft: `${draft} [Edited by human]`,
        }),
        deliverOutput: async ({ content, destination }) => {
          delivered.push({ content, destination });
          return 'delivered';
        },
        runAgentNode: async ({ nodeId }) =>
          nodeId === 'triage' ? 'URGENT P0 bug' : `output-${nodeId}`,
      },
      new AbortController().signal,
    );

    expect(res.status).toBe('succeeded');
    expect(res.skippedNodes).toContain('archive');
    expect(res.completedNodes).toContain('qa');
    expect(delivered).toEqual([
      { content: 'output-draft [Edited by human]', destination: 'slack' },
    ]);

    // Reject cycles
    expect(() =>
      validateWorkflowGraph({
        entryNodeId: 'a',
        id: 'cyc',
        name: 'Cyclic',
        nodes: [
          { botId: 'b', id: 'a', kind: 'agent', label: 'A', next: ['b'] },
          { botId: 'b', id: 'b', kind: 'agent', label: 'B', next: ['a'] },
        ],
      }),
    ).toThrow('PANABOT_WORKFLOW_CYCLE');

    // Converts legacy linear workflow cleanly
    const converted = linearToWorkflowGraph({
      id: 'lin',
      name: 'Legacy',
      steps: [
        { botId: 'b1', instruction: 'Step 1' },
        { botId: 'b2', ifPreviousIncludes: 'OK', instruction: 'Step 2' },
      ],
    });
    expect(() => validateWorkflowGraph(converted)).not.toThrow();
  });

  it('computes interval, weekly, monthly, and 5-field cron schedules and exports RFC 5545 ICS', () => {
    const base = Date.UTC(2026, 0, 5, 8, 0, 0); // Monday Jan 5 2026 08:00 UTC
    expect(nextExtendedOccurrence({ everyMinutes: 30, kind: 'interval' }, base)).toBe(
      base + 30 * 60_000,
    );
    const weekly = nextExtendedOccurrence(
      { daysOfWeek: [3], kind: 'weekly', time: '09:00', timezone: 'UTC' },
      base,
    );
    expect(new Date(weekly).getUTCDay()).toBe(3); // Wednesday

    const monthly = nextExtendedOccurrence(
      { dayOfMonth: 15, kind: 'monthly', time: '10:30', timezone: 'UTC' },
      base,
    );
    expect(new Date(monthly).getUTCDate()).toBe(15);

    const cronNext = nextExtendedOccurrence(
      { expression: '15 9 * * 1-5', kind: 'cron', timezone: 'UTC' },
      base,
    );
    expect(new Date(cronNext).getUTCHours()).toBe(9);
    expect(new Date(cronNext).getUTCMinutes()).toBe(15);

    const ics = exportRoutinesToIcs([
      {
        enabled: true,
        id: 'r1',
        name: 'Morning Report',
        nextAt: cronNext,
        prompt: 'Check metrics',
      },
    ]);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('SUMMARY:Morning Report');
  });

  it('serves authenticated loopback local API with wait mode and resolves event waits + two-way replies', async () => {
    const runs = new Map<
      string,
      { id: string; reason: string | null; result: string; status: string }
    >();
    const api = new PanabotLocalApi({
      getRun: async (id) => runs.get(id) ?? null,
      listBots: async () => [
        { id: '11111111-1111-4111-8111-111111111111', model: 'auto', name: 'Ops' },
      ],
      startRun: async ({ prompt }) => {
        const id = randomUUID();
        runs.set(id, { id, reason: null, result: '', status: 'queued' });
        setTimeout(() => {
          runs.set(id, { id, reason: null, result: `Handled: ${prompt}`, status: 'succeeded' });
        }, 40);
        return { id };
      },
    });
    const { token } = await api.start(0);
    try {
      const unauth = await fetch(`${api.baseUrl}/v1/bots`);
      expect(unauth.status).toBe(401);

      const res = await fetch(`${api.baseUrl}/v1/runs`, {
        body: JSON.stringify({
          botId: '11111111-1111-4111-8111-111111111111',
          prompt: 'Run nightly check',
          wait: true,
        }),
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        method: 'POST',
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as { run: { result: string; status: string } };
      expect(data.run).toMatchObject({ result: 'Handled: Run nightly check', status: 'succeeded' });
    } finally {
      await api.stop();
    }

    // Event waits + two-way channel reply
    const repo = new PanabotRepository(root, scope);
    try {
      const wait = repo.eventWaits.register('bot-1', 'github', { repo: 'Panafor/Aico' }, 'run-1');
      expect(repo.eventWaits.listWaiting('github')).toHaveLength(1);
      const resolved = repo.eventWaits.matchAndResolve(
        'github',
        JSON.stringify({ action: 'opened', repository: 'Panafor/Aico', title: 'Fix crash' }),
      );
      expect(resolved).toHaveLength(1);
      expect(resolved[0]!.id).toBe(wait.id);

      const fetcher = vi.fn(async () => Response.json({ ok: true })) as unknown as typeof fetch;
      const slack = await deliverChannelReply(
        {
          channel: 'C123',
          provider: 'slack',
          text: 'Replied in thread',
          threadTs: '1700.0001',
          token: 'xoxb-test',
        },
        fetcher,
      );
      expect(slack.ok).toBe(true);
    } finally {
      repo.close();
    }
  });
});
