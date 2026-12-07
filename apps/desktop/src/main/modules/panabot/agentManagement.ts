import { randomUUID } from 'node:crypto';

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { z } from 'zod';

import type { PanabotBot } from '~common/panabot/contracts';

import type { ComputerTool } from './device/computer';
import { redactSensitiveText } from './files';
import type { PanabotRepository } from './repository';
import { portraitSchema } from './validation';

export const agentManagementTools: ComputerTool[] = [
  {
    function: {
      description: 'List all active agents in this workspace with their ids, models, and roles.',
      name: 'list_agents',
      parameters: { additionalProperties: false, properties: {}, type: 'object' },
    },
    type: 'function',
  },
  {
    function: {
      description:
        'Create a new agent profile from a natural-language specification (name, instructions, model, optional fallbackModel).',
      name: 'create_agent',
      parameters: {
        additionalProperties: false,
        properties: {
          fallbackModel: { type: 'string' },
          instructions: { type: 'string' },
          model: { type: 'string' },
          name: { type: 'string' },
        },
        required: ['instructions', 'name'],
        type: 'object',
      },
    },
    type: 'function',
  },
  {
    function: {
      description: 'Update an existing agent’s name, instructions, model, or fallbackModel.',
      name: 'update_agent',
      parameters: {
        additionalProperties: false,
        properties: {
          botId: { type: 'string' },
          fallbackModel: { type: 'string' },
          instructions: { type: 'string' },
          model: { type: 'string' },
          name: { type: 'string' },
        },
        required: ['botId'],
        type: 'object',
      },
    },
    type: 'function',
  },
];

const agentToolNames = new Set(agentManagementTools.map((t) => t.function.name));

export function isAgentManagementTool(name: string): boolean {
  return agentToolNames.has(name);
}

export function executeAgentManagementTool(
  repo: PanabotRepository,
  name: string,
  rawArgs: string,
  defaultModel: string,
): string {
  let raw: unknown;
  try {
    raw = rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return JSON.stringify({ status: 'invalid_arguments' });
  }

  if (name === 'list_agents') {
    const bots = repo
      .snapshot()
      .bots.filter((b) => !b.archived)
      .map((b) => ({
        fallbackModel: b.fallbackModel,
        id: b.id,
        instructions: b.instructions.slice(0, 300),
        model: b.model,
        name: b.name,
      }));
    return JSON.stringify({ agents: bots });
  }

  if (name === 'create_agent') {
    const parsed = z
      .object({
        fallbackModel: z.string().min(1).max(160).optional(),
        instructions: z.string().trim().min(1).max(16_000),
        model: z.string().min(1).max(160).optional(),
        name: z.string().trim().min(1).max(100),
      })
      .strict()
      .safeParse(raw);
    if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
    const snap = repo.execute({
      commandId: randomUUID(),
      ...(parsed.data.fallbackModel && { fallbackModel: parsed.data.fallbackModel }),
      instructions: parsed.data.instructions,
      model: parsed.data.model ?? defaultModel,
      name: parsed.data.name,
      type: 'saveBot',
    });
    const created = snap.bots.findLast((b) => b.name === parsed.data.name);
    return JSON.stringify({ agent: created, status: 'created' });
  }

  if (name === 'update_agent') {
    const parsed = z
      .object({
        botId: z.string().uuid(),
        fallbackModel: z.string().min(1).max(160).optional(),
        instructions: z.string().trim().min(1).max(16_000).optional(),
        model: z.string().min(1).max(160).optional(),
        name: z.string().trim().min(1).max(100).optional(),
      })
      .strict()
      .safeParse(raw);
    if (!parsed.success) return JSON.stringify({ status: 'invalid_arguments' });
    const existing = repo.getBot(parsed.data.botId);
    if (!existing || existing.archived) return JSON.stringify({ status: 'not_found' });
    repo.execute({
      commandId: randomUUID(),
      expectedRevision: existing.revision,
      ...(parsed.data.fallbackModel !== undefined
        ? { fallbackModel: parsed.data.fallbackModel }
        : existing.fallbackModel
          ? { fallbackModel: existing.fallbackModel }
          : {}),
      id: existing.id,
      instructions: parsed.data.instructions ?? existing.instructions,
      model: parsed.data.model ?? existing.model,
      name: parsed.data.name ?? existing.name,
      ...(existing.portrait && { portrait: existing.portrait }),
      ...(existing.reasoningEffort && { reasoningEffort: existing.reasoningEffort }),
      type: 'saveBot',
    });
    return JSON.stringify({ agent: repo.getBot(existing.id), status: 'updated' });
  }

  return JSON.stringify({ status: 'unknown_tool' });
}

const MAX_BUNDLE_ZIP_BYTES = 5 * 1024 * 1024;
const MAX_BUNDLE_UNZIPPED_BYTES = 8 * 1024 * 1024;
const MAX_BUNDLE_ENTRIES = 64;

const agentBundleSchema = z.object({
  bot: z.object({
    fallbackModel: z.string().max(160).nullable().optional(),
    instructions: z.string().max(32_000),
    model: z.string().max(160),
    name: z.string().min(1).max(120),
    portrait: portraitSchema.nullable().optional(),
    reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  }),
  memories: z
    .array(z.object({ content: z.string().max(8000), tags: z.array(z.string().max(64)).max(24) }))
    .max(500)
    .default([]),
  routines: z
    .array(
      z.object({
        enabled: z.boolean(),
        name: z.string().max(120),
        prompt: z.string().max(16_000),
        time: z.string().max(16),
        timezone: z.string().max(100),
      }),
    )
    .max(100)
    .default([]),
  skills: z
    .array(z.object({ content: z.string().max(32_000), name: z.string().max(120) }))
    .max(100)
    .default([]),
  version: z.literal(1),
});

export function exportAgentBundle(repo: PanabotRepository, botId: string): Buffer {
  const snap = repo.snapshot();
  const bot = snap.bots.find((b) => b.id === botId);
  if (!bot) throw new Error('PANABOT_NOT_FOUND');
  const skills = snap.skills
    .filter((s) => s.botIds.includes(botId))
    .map((s) => ({ content: s.content, name: s.name }));
  const routines = snap.routines
    .filter((r) => r.botId === botId)
    .map((r) => ({
      enabled: false,
      name: r.name,
      prompt: r.prompt,
      time: r.time,
      timezone: r.timezone,
    }));
  const memories = repo.memory
    .list('agent', botId)
    .map((m) => ({ content: m.content, tags: m.tags }));

  const manifest = {
    bot: {
      ...(bot.fallbackModel !== undefined && { fallbackModel: bot.fallbackModel }),
      instructions: bot.instructions,
      model: bot.model,
      name: bot.name,
      ...(bot.portrait && { portrait: bot.portrait }),
      ...(bot.reasoningEffort && { reasoningEffort: bot.reasoningEffort }),
    },
    memories,
    routines,
    skills,
    version: 1 as const,
  };
  return Buffer.from(zipSync({ 'agent-bundle.json': strToU8(JSON.stringify(manifest, null, 2)) }));
}

export function importAgentBundle(
  repo: PanabotRepository,
  zipBytes: Buffer,
  fallbackDefaultModel: string,
): PanabotBot {
  if (zipBytes.length === 0 || zipBytes.length > MAX_BUNDLE_ZIP_BYTES) {
    throw new Error('PANABOT_FILE_TOO_LARGE');
  }
  let entryCount = 0;
  let totalUnzipped = 0;
  const files = unzipSync(zipBytes, {
    filter: (file) => {
      entryCount++;
      totalUnzipped += file.originalSize;
      if (
        entryCount > MAX_BUNDLE_ENTRIES ||
        totalUnzipped > MAX_BUNDLE_UNZIPPED_BYTES ||
        file.originalSize > MAX_BUNDLE_UNZIPPED_BYTES
      ) {
        throw new Error('PANABOT_FILE_TOO_LARGE');
      }
      return file.name === 'agent-bundle.json';
    },
  });
  const raw = files['agent-bundle.json'];
  if (!raw || raw.byteLength > MAX_BUNDLE_UNZIPPED_BYTES) throw new Error('PANABOT_FILE_FORMAT');
  const parsed = agentBundleSchema.parse(JSON.parse(strFromU8(raw)));
  const beforeIds = new Set(repo.snapshot().bots.map((b) => b.id));
  const after = repo.execute({
    commandId: randomUUID(),
    ...(parsed.bot.fallbackModel !== undefined && { fallbackModel: parsed.bot.fallbackModel }),
    instructions: parsed.bot.instructions,
    model: parsed.bot.model || fallbackDefaultModel,
    name: parsed.bot.name,
    ...(parsed.bot.portrait && { portrait: parsed.bot.portrait }),
    ...(parsed.bot.reasoningEffort && { reasoningEffort: parsed.bot.reasoningEffort }),
    type: 'saveBot',
  });
  const created = after.bots.find((b) => !beforeIds.has(b.id));
  if (!created) throw new Error('PANABOT_LOCAL_ERROR');

  for (const skill of parsed.skills) {
    repo.execute({
      botIds: [created.id],
      commandId: randomUUID(),
      content: skill.content,
      name: skill.name,
      type: 'saveSkill',
    });
  }
  for (const routine of parsed.routines) {
    repo.execute({
      botId: created.id,
      commandId: randomUUID(),
      enabled: false,
      name: routine.name,
      prompt: routine.prompt,
      time: routine.time,
      timezone: routine.timezone,
      type: 'saveRoutine',
    });
  }
  for (const mem of parsed.memories) {
    repo.memory.save('agent', created.id, mem.content, mem.tags);
  }
  return created;
}

export function buildRedactedDiagnosticReport(
  repo: PanabotRepository,
  extra?: Record<string, unknown>,
): string {
  const snap = repo.snapshot();
  const report = {
    botCount: snap.bots.length,
    dashboardCards: repo.richOutputs.listCards().length,
    generatedAt: new Date().toISOString(),
    groupCount: snap.groups.length,
    platform: process.platform,
    recentRuns: snap.runs.slice(0, 20).map((r) => ({
      botId: r.botId,
      createdAt: r.createdAt,
      id: r.id,
      model: r.model,
      reason: r.reason,
      status: r.status,
    })),
    routineCount: snap.routines.length,
    skillCount: snap.skills.length,
    workflowCount: snap.workflows.length,
    ...extra,
  };
  return redactSensitiveText(JSON.stringify(report, null, 2));
}
