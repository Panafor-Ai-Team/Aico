import { z } from 'zod';

import { MAX_DRAFT_ATTACHMENTS } from '~common/panabot/attachmentLimits.json';
import type { PanabotCommand, PanabotScope } from '~common/panabot/contracts';
import {
  PORTRAIT_COLOR_PATTERN,
  PORTRAIT_IMAGE_MAX_LENGTH,
  PORTRAIT_IMAGE_PATTERN,
  portraitOptions,
} from '~common/panabot/portrait';

import { workflowGraphSchema } from './workflows/graphEngine';

const scheduleRuleSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('daily'),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      timezone: z.string().min(1).max(80),
    })
    .strict(),
  z
    .object({
      daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1).max(7),
      kind: z.literal('weekly'),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      timezone: z.string().min(1).max(80),
    })
    .strict(),
  z
    .object({
      dayOfMonth: z.number().int().min(1).max(31),
      kind: z.literal('monthly'),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      timezone: z.string().min(1).max(80),
    })
    .strict(),
  z
    .object({
      everyMinutes: z.number().int().min(1).max(10_080),
      kind: z.literal('interval'),
    })
    .strict(),
  z
    .object({
      expression: z.string().trim().min(5).max(120),
      kind: z.literal('cron'),
      timezone: z.string().min(1).max(80),
    })
    .strict(),
]);

const id = z.string().uuid();
const name = z.string().trim().min(1).max(180);
const organizationId = z.string().trim().min(1).max(180);
const prompt = z.string().trim().min(1).max(32_000);
const rev = z.number().int().nonnegative();
const create = { commandId: id, expectedRevision: rev.optional(), id: id.optional(), name };
const references = z.array(id).max(32);
const scope = z
  .object({
    organizationId: organizationId.nullable(),
    ownerKey: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const portraitSchema = z
  .object({
    color: z.string().regex(PORTRAIT_COLOR_PATTERN).optional(),
    customImage: z.string().max(PORTRAIT_IMAGE_MAX_LENGTH).regex(PORTRAIT_IMAGE_PATTERN).optional(),
    face: z.enum(portraitOptions.face).optional(),
    glasses: z.enum(portraitOptions.glasses).optional(),
    hat: z.enum(portraitOptions.hat).optional(),
    type: z.enum(portraitOptions.type).optional(),
  })
  .strict();

const command = z.discriminatedUnion('type', [
  z
    .object({
      ...create,
      fallbackModel: z.string().trim().min(1).max(250).nullable().optional(),
      instructions: z.string().max(32_000),
      model: z.string().trim().min(1).max(250),
      portrait: portraitSchema.nullable().optional(),
      reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
      type: z.literal('saveBot'),
    })
    .strict(),
  z
    .object({
      archived: z.boolean(),
      commandId: id,
      expectedRevision: rev,
      id,
      type: z.literal('archiveBot'),
    })
    .strict(),
  z
    .object({
      botId: id,
      commandId: id,
      groupId: id.optional(),
      attachmentIds: z.array(id).max(MAX_DRAFT_ATTACHMENTS).optional(),
      prompt,
      threadId: id.optional(),
      type: z.literal('startRun'),
      walletOrganizationId: organizationId.optional(),
    })
    .strict(),
  z.object({ ...create, botId: id, type: z.literal('saveThread') }).strict(),
  z.object({ commandId: id, id, type: z.literal('cancelRun') }).strict(),
  z.object({ commandId: id, executionId: id, type: z.literal('cancelWorkflow') }).strict(),
  z.object({ answer: prompt, commandId: id, id, type: z.literal('answerRun') }).strict(),
  z
    .object({
      commandId: id,
      expectedStatus: z.enum(['paused', 'blocked', 'failed', 'needs_review']),
      id,
      reviewConfirmed: z.literal(true).optional(),
      type: z.literal('retryRun'),
    })
    .strict(),
  z.object({ ...create, botIds: references.min(1), type: z.literal('saveGroup') }).strict(),
  z
    .object({ ...create, botIds: references, content: prompt, type: z.literal('saveSkill') })
    .strict(),
  z
    .object({
      ...create,
      company: z.string().trim().max(250),
      email: z.union([z.literal(''), z.string().max(254).email()]),
      notes: z.string().max(16_000),
      phone: z.string().trim().max(64),
      stage: z.enum(['lead', 'customer', 'former']),
      type: z.literal('saveContact'),
    })
    .strict(),
  z
    .object({
      ...create,
      graph: workflowGraphSchema.optional(),
      steps: z
        .array(
          z
            .object({
              botId: id,
              ifPreviousIncludes: z.string().trim().min(1).max(160).optional(),
              instruction: prompt,
            })
            .strict(),
        )
        .min(1)
        .max(12),
      type: z.literal('saveWorkflow'),
    })
    .strict(),
  z
    .object({
      commandId: id,
      contactId: id.optional(),
      expectedRevision: rev,
      id,
      prompt,
      type: z.literal('startWorkflow'),
    })
    .strict(),
  z
    .object({
      ...create,
      botId: id,
      enabled: z.boolean(),
      prompt,
      scheduleRule: scheduleRuleSchema.optional(),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      timezone: z.string().min(1).max(80),
      type: z.literal('saveRoutine'),
    })
    .strict(),
]);

function parse<T>(result: { data?: T; success: boolean }): T {
  if (!result.success) throw new Error('PANABOT_INVALID_INPUT');
  return result.data!;
}

export const readCommand = (value: unknown): PanabotCommand =>
  parse(command.safeParse(value)) as PanabotCommand;
export const readScope = (value: unknown): PanabotScope =>
  parse(scope.safeParse(value)) as PanabotScope;
export const readId = (value: unknown): string => parse(id.safeParse(value));
export const readWalletOrganizationId = (value: unknown): string | undefined =>
  parse(organizationId.optional().safeParse(value));
export const readSequence = (value: unknown): number => parse(rev.safeParse(value));
export const readConsent = (value: unknown): boolean => parse(z.boolean().safeParse(value));
