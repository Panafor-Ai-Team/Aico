import { randomUUID } from 'node:crypto';

import { pickPreferredDefaultOpenRouterModelId } from '@lobechat/business-const';

import type { PanabotBot, PanabotModel, PanabotScope } from '~common/panabot/contracts';

import type { PanabotRepository } from './repository';

/**
 * Ensures a run uses an available model from the live catalog. When the
 * requested model is no longer available (removed, disabled, or revoked),
 * switches to the bot's fallback model if available, otherwise the preferred
 * available catalog model, and persists the repair onto the bot profile.
 */
export async function resolveAvailablePanabotModel(params: {
  bot: PanabotBot | undefined;
  listModels: (scope: PanabotScope, signal: AbortSignal) => Promise<PanabotModel[]>;
  repo: PanabotRepository;
  requestedModelId: string;
  scope: PanabotScope;
  signal: AbortSignal;
}): Promise<string> {
  const { bot, listModels, repo, requestedModelId, scope, signal } = params;
  const available = await listModels(scope, signal);
  if (available.some((item) => item.id === requestedModelId)) return requestedModelId;
  if (available.length === 0) return requestedModelId;

  const preferredId = pickPreferredDefaultOpenRouterModelId(available.map((item) => item.id));
  const fallback =
    (bot?.fallbackModel && available.find((item) => item.id === bot.fallbackModel)) ??
    (preferredId ? available.find((item) => item.id === preferredId) : undefined) ??
    available[0];
  if (!fallback) return requestedModelId;

  if (bot && !bot.archived && bot.model !== fallback.id) {
    try {
      const reasoningEffort =
        bot.reasoningEffort && fallback.reasoningEfforts?.includes(bot.reasoningEffort)
          ? bot.reasoningEffort
          : undefined;
      repo.execute({
        commandId: randomUUID(),
        expectedRevision: bot.revision,
        ...(bot.fallbackModel !== undefined && { fallbackModel: bot.fallbackModel }),
        id: bot.id,
        instructions: bot.instructions,
        model: fallback.id,
        name: bot.name,
        ...(bot.portrait !== undefined && { portrait: bot.portrait }),
        ...(reasoningEffort && { reasoningEffort }),
        type: 'saveBot',
      });
    } catch {
      /* Concurrent edit may have moved the bot; still proceed with the available model. */
    }
  }

  return fallback.id;
}
