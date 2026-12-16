import { assertManagedIssuer, isPanaken, PANAKEN_ORIGIN } from '@lobechat/const/panaken';
import { ModelProvider } from 'model-bank';

import type { OpenAICompatibleFactoryOptions } from '../../core/openaiCompatible';
import { createOpenAICompatibleRuntime } from '../../core/openaiCompatible';
import { resolveAutoModel } from './autoRouting';
import { createCheapVibeCodeVideo, pollCheapVibeCodeVideoStatus } from './createVideo';
import { fetchCheapVibeCodeModels } from './modelFetch';
import { collapseNullableParameterTypes } from './toolSchema';

export type { CheapVibeCodeAutoRoute } from './autoRouting';
export {
  DEFAULT_CVC_AUTO_ROUTE,
  isAutoModelId,
  resolveAutoModel,
  resolveAutoRoute,
} from './autoRouting';
export {
  createCheapVibeCodeVideo,
  DEFAULT_CVC_VIDEO_BASE_URL,
  pollCheapVibeCodeVideoStatus,
} from './createVideo';
export {
  cvcMultiplierToPricing,
  DEFAULT_CVC_TOKENS_PER_USD,
  fetchCheapVibeCodeModels,
  mapCheapVibeCodeModelCard,
} from './modelFetch';

/**
 * CheapVibeCode is OpenAI-compatible on `/v1/chat/completions`, including
 * streaming (usage arrives in the final chunk with `stream_options`) and tool
 * calls. What it lacks is everything around the edges: no `:online` search
 * plugin, no provider routing preferences, no multi-provider fallback. Their own
 * guidance for an unavailable upstream is a Primary/Fallback *domain* switch,
 * which is why `baseURL` is configurable per deployment rather than pinned.
 */
export const params = {
  // `ru.` is CVC's fallback origin: the primary stalls from the Iran servers.
  // Overridable so a latency comparison between origins needs no code change.
  baseURL: process.env.CHEAPVIBECODE_CHAT_BASE_URL || 'https://ru.cheapvibecode.ru/v1',
  chatCompletion: {
    handlePayload: (payload) => {
      const {
        enabledSearch: _enabledSearch,
        imageAspectRatio: _imageAspectRatio,
        imageResolution: _imageResolution,
        thinking,
        thinkingLevel,
        reasoning_effort,
        ...rest
      } = payload as any;

      // Drop Google-shaped thinking fields — CVC is OpenAI-compatible and uses
      // `reasoning_effort` (low/medium/high) as the per-request switch. Forward
      // that field when present so Params / Auto routing actually reach upstream.
      void thinking;
      void thinkingLevel;

      return {
        ...rest,
        // CheapVibeCode has no `auto` route, so the product Auto router resolves
        // to a concrete model here — see ./autoRouting. Any other id passes
        // through untouched.
        model: resolveAutoModel(payload),
        // See ./toolSchema: a `[T, "null"]` parameter type makes CVC drop the call.
        ...(rest.tools ? { tools: collapseNullableParameterTypes(rest.tools) } : {}),
        ...(reasoning_effort ? { reasoning_effort } : {}),
        stream: payload.stream ?? true,
      } as any;
    },
  },
  chatCompletionsOnly: true,
  createVideo: createCheapVibeCodeVideo,
  debug: {
    chatCompletion: () => process.env.DEBUG_CHEAPVIBECODE_CHAT_COMPLETION === '1',
  },
  generateObject: {
    handlePayload: (payload, requestPayload) => ({
      ...requestPayload,
      model: resolveAutoModel(payload),
    }),
  },
  handlePollVideoStatus: async (requestId, options) =>
    pollCheapVibeCodeVideoStatus(requestId, { apiKey: options.apiKey }),
  models: fetchCheapVibeCodeModels,
  provider: ModelProvider.CheapVibeCode,
} satisfies OpenAICompatibleFactoryOptions;

const CompatibleRuntime = createOpenAICompatibleRuntime(params);

export class LobeCheapVibeCodeAI extends CompatibleRuntime {
  constructor(options: ConstructorParameters<typeof CompatibleRuntime>[0] = {}) {
    assertManagedIssuer(options.apiKey?.trim() || '');
    super(
      isPanaken()
        ? {
            ...options,
            baseURL: `${PANAKEN_ORIGIN}/v1`,
            fetchOptions: { ...options.fetchOptions, redirect: 'error' },
          }
        : options,
    );
  }
}
