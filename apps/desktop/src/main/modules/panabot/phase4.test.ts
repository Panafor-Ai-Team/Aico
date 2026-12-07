import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  buildRedactedDiagnosticReport,
  executeAgentManagementTool,
  exportAgentBundle,
  importAgentBundle,
} from './agentManagement';
import { executeCollaborationTool } from './collaboration';
import { loadSkillPackage } from './localMcp';
import { PanabotRepository } from './repository';

let root: string;
const scope = { organizationId: null, ownerKey: 'phase4-owner' };

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'panabot-phase4-'));
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

describe('Phase 4: Multi-agent collaboration, agent authoring, portability, local MCP, and skill packages', () => {
  it('supports shared channels, task delegation, owner reassignment, and artifact handoff', () => {
    const repo = new PanabotRepository(root, scope);
    try {
      const s1 = repo.execute({
        commandId: randomUUID(),
        instructions: 'Researcher',
        model: 'openai/gpt-4o',
        name: 'Researcher',
        type: 'saveBot',
      });
      const researcher = s1.bots[0]!;
      const s2 = repo.execute({
        commandId: randomUUID(),
        instructions: 'Writer',
        model: 'openai/gpt-4o',
        name: 'Writer',
        type: 'saveBot',
      });
      const writer = s2.bots.find((b) => b.name === 'Writer')!;
      const gSnap = repo.execute({
        botIds: [researcher.id, writer.id],
        commandId: randomUUID(),
        name: 'Content Team',
        type: 'saveGroup',
      });
      const group = gSnap.groups[0]!;

      const enqueued: Array<{ botId: string; prompt: string }> = [];
      const dispatch = {
        enqueueAgentWork: (input: { botId: string; prompt: string }) => {
          enqueued.push(input);
          return randomUUID();
        },
        getBotName: (id: string) => repo.getBot(id)?.name,
      };

      const artifactId = randomUUID();
      const delegated = JSON.parse(
        executeCollaborationTool(
          repo.collaboration,
          dispatch,
          'delegate_task',
          JSON.stringify({
            artifactIds: [artifactId],
            description: 'Draft executive summary from attached notes',
            ownerBotId: writer.id,
            title: 'Executive Summary',
          }),
          { botId: researcher.id, botName: researcher.name, groupId: group.id },
        ),
      );
      expect(delegated.status).toBe('delegated');
      expect(delegated.task.artifactIds).toEqual([artifactId]);
      expect(enqueued).toHaveLength(1);
      expect(enqueued[0]!.botId).toBe(writer.id);

      // Reassign back to researcher mid-flight
      const reassigned = JSON.parse(
        executeCollaborationTool(
          repo.collaboration,
          dispatch,
          'reassign_task_owner',
          JSON.stringify({
            note: 'Need one more citation',
            ownerBotId: researcher.id,
            taskId: delegated.task.id,
          }),
          { botId: writer.id, botName: writer.name, groupId: group.id },
        ),
      );
      expect(reassigned.status).toBe('reassigned');
      expect(reassigned.task.ownerBotId).toBe(researcher.id);

      // Shared channel messages recorded
      const messages = repo.collaboration.listChannelMessages(group.id);
      expect(messages.length).toBeGreaterThanOrEqual(1);
      expect(messages[0]!.artifactIds).toEqual([artifactId]);
    } finally {
      repo.close();
    }
  });

  it('creates/updates agents from chat, exports/imports portable bundles, and redacts diagnostics', () => {
    const repo = new PanabotRepository(root, scope);
    try {
      const created = JSON.parse(
        executeAgentManagementTool(
          repo,
          'create_agent',
          JSON.stringify({
            fallbackModel: 'anthropic/claude-3.5-sonnet',
            instructions: 'Analyze sales metrics',
            model: 'openai/gpt-4o',
            name: 'Finance Analyst',
          }),
          'openai/gpt-4o',
        ),
      );
      expect(created.status).toBe('created');
      expect(created.agent.fallbackModel).toBe('anthropic/claude-3.5-sonnet');

      const portrait = {
        color: '#2563eb',
        customImage: 'data:image/png;base64,iVBORw0KGgo=',
        hat: 'crown' as const,
      };
      repo.execute({
        commandId: randomUUID(),
        expectedRevision: created.agent.revision,
        fallbackModel: created.agent.fallbackModel,
        id: created.agent.id,
        instructions: created.agent.instructions,
        model: created.agent.model,
        name: created.agent.name,
        portrait,
        type: 'saveBot',
      });

      repo.memory.save('agent', created.agent.id, 'Fiscal year starts in April', ['finance']);
      repo.execute({
        botIds: [created.agent.id],
        commandId: randomUUID(),
        content: 'Use IFRS formatting',
        name: 'IFRS Skill',
        type: 'saveSkill',
      });

      const bundle = exportAgentBundle(repo, created.agent.id);
      const imported = importAgentBundle(repo, bundle, 'openai/gpt-4o');
      expect(imported.id).not.toBe(created.agent.id);
      expect(imported.name).toBe('Finance Analyst');
      expect(imported.fallbackModel).toBe('anthropic/claude-3.5-sonnet');
      expect(imported.portrait).toEqual(portrait);
      expect(repo.memory.list('agent', imported.id)).toHaveLength(1);

      const diag = buildRedactedDiagnosticReport(repo, {
        debugNote: 'api_key=sk-1234567890abcdef1234567890',
      });
      expect(diag).not.toContain('sk-1234567890abcdef1234567890');
      expect(diag).toContain('[redacted]');
    } finally {
      repo.close();
    }
  });

  it('registers local MCP servers and loads multi-file skill packages', async () => {
    const repo = new PanabotRepository(root, scope);
    try {
      const server = repo.localMcp.upsertServer({
        config: { args: ['-y', 'mcp-hello-world'], command: 'npx', transport: 'stdio' },
        name: 'Hello MCP',
      });
      expect(repo.localMcp.listServers()).toHaveLength(1);
      const listed = JSON.parse(
        await repo.localMcp.executeAgentTool(
          'local_mcp_list_servers',
          '{}',
          undefined,
          new AbortController().signal,
        ),
      );
      expect(listed.servers[0]).toMatchObject({
        id: server.id,
        name: 'Hello MCP',
        transport: 'stdio',
      });

      // Multi-file skill package
      const skillDir = path.join(root, 'skills', 'deploy-check');
      await mkdir(path.join(skillDir, 'scripts'), { recursive: true });
      await writeFile(
        path.join(skillDir, 'SKILL.md'),
        '---\nname: deploy-check\ndescription: Verify release readiness\n---\nAlways run smoke tests.',
      );
      await writeFile(path.join(skillDir, 'scripts', 'verify.sh'), '#!/bin/sh\necho ok\n');
      const pkg = await loadSkillPackage(skillDir);
      expect(pkg.name).toBe('deploy-check');
      expect(pkg.description).toBe('Verify release readiness');
      expect(pkg.files.some((f) => f.includes('verify.sh'))).toBe(true);
    } finally {
      repo.close();
    }
  });
});
