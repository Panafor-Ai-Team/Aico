import { BRANDING_NAME, OFFICIAL_URL } from '@lobechat/const';
import { ModelProvider } from 'model-bank';

import type { OpenAICompatibleFactoryOptions } from '../../core/openaiCompatibleFactory';
import { createOpenAICompatibleRuntime } from '../../core/openaiCompatibleFactory';
import { createOpenRouterVideo, pollOpenRouterVideoStatus } from './createVideo';
import { openRouterImageConfig } from './imageConfig';
import { fetchOpenRouterModels } from './modelFetch';
import type { OpenRouterReasoning } from './type';

export {
  fetchOpenRouterModels,
  mapOpenRouterModelCard,
  typeFromOpenRouterOutputModalities,
} from './modelFetch';

export const params = {
  baseURL: 'https://openrouter.ai/api/v1',
  chatCompletion: {
    handlePayload: (payload) => {
      const {
        reasoning_effort,
        thinking,
        reasoning: _reasoning,
        thinkingLevel,
        imageAspectRatio,
        imageResolution,
        model,
        ...rest
      } = payload;

      let reasoning: OpenRouterReasoning | undefined;

      if (
        thinking?.type ||
        thinking?.budget_tokens !== undefined ||
        reasoning_effort ||
        thinkingLevel
      ) {
        if (thinking?.type === 'disabled') {
          reasoning = { enabled: false };
        } else if (thinking?.budget_tokens !== undefined) {
          reasoning = {
            max_tokens: thinking?.budget_tokens,
          };
        } else if (reasoning_effort) {
          reasoning = { effort: reasoning_effort };
        } else if (thinkingLevel) {
          reasoning = { effort: thinkingLevel };
        }
      }

      // Add modalities and image_config for image generation models
      const isImageModel = model.includes('-image') || model.includes('flux');
      const modalities =
        (payload as any).modalities ?? (isImageModel ? ['image', 'text'] : undefined);

      const image_config =
        (payload as any).image_config ??
        (isImageModel ? openRouterImageConfig(imageAspectRatio, imageResolution) : undefined);

      return {
        ...rest,
        ...(image_config && { image_config }),
        ...(modalities && { modalities }),
        model: payload.enabledSearch ? `${payload.model}:online` : payload.model,
        ...(reasoning && { reasoning }),
        stream: payload.stream ?? true,
      } as any;
    },
  },
  constructorOptions: {
    defaultHeaders: {
      'HTTP-Referer': OFFICIAL_URL,
      'X-Title': BRANDING_NAME,
    },
  },
  createVideo: createOpenRouterVideo,
  debug: {
    chatCompletion: () => process.env.DEBUG_OPENROUTER_CHAT_COMPLETION === '1',
  },
  // OpenRouter has no /images/edits route — editing goes through
  // /images/generations with an `input_references` array. Without this,
  // every reference-image edit fails with a bare `404 Not Found`.
  imageEditMode: 'inputReferences',
  handlePollVideoStatus: async (inferenceId, options) =>
    pollOpenRouterVideoStatus(inferenceId, {
      apiKey: options.apiKey,
      baseURL: options.baseURL || 'https://openrouter.ai/api/v1',
    }),
  models: fetchOpenRouterModels,
  provider: ModelProvider.OpenRouter,
} satisfies OpenAICompatibleFactoryOptions;

export const LobeOpenRouterAI = createOpenAICompatibleRuntime(params);
