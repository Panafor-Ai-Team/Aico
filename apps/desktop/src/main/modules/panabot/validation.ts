import { z } from 'zod';

import type { PanabotCommand, PanabotScope } from '~common/panabot/contracts';
import { portraitOptions } from '~common/panabot/portrait';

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
const command = z.discriminatedUnion('type', [
  z
    .object({
      ...create,
      fallbackModel: z.string().trim().min(1).max(250).nullable().optional(),
      instructions: z.string().max(32_000),
      model: z.string().trim().min(1).max(250),
      portrait: z
        .object({
          face: z.enum(portraitOptions.face).optional(),
          glasses: z.enum(portraitOptions.glasses).optional(),
          hat: z.enum(portraitOptions.hat).optional(),
          type: z.enum(portraitOptions.type).optional(),
        })
        .strict()
        .nullable()
        .optional(),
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
      attachmentIds: z.array(id).max(8).optional(),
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
      expectedStatus: z.enum(['paused', 'blocked', 'needs_review']),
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
