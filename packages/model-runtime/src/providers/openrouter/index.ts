import { BRANDING_NAME, OFFICIAL_URL } from '@lobechat/const';
import { ModelProvider } from 'model-bank';

import type { OpenAICompatibleFactoryOptions } from '../../core/openaiCompatible';
import { createOpenAICompatibleRuntime } from '../../core/openaiCompatible';
import { processMultiProviderModelList } from '../../utils/modelParse';
import { createOpenRouterVideo, pollOpenRouterVideoStatus } from './createVideo';
import { openRouterImageConfig } from './imageConfig';
import { fetchOpenRouterModels } from './modelFetch';
import { formatPrice } from './openRouterPricing';
import type { OpenRouterModelCard, OpenRouterReasoning } from './type';

export {
  fetchOpenRouterModels,
  mapOpenRouterModelCard,
  typeFromOpenRouterOutputModalities,
} from './modelFetch';

const fetchOpenRouterDecisionModels = async () => {
  const url = new URL('https://openrouter.ai/api/v1/models');
  url.searchParams.set('output_modalities', 'decisions');

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`OpenRouter decision models API request failed with status ${response.status}`);
  }

  const data = (await response.json()) as { data: OpenRouterModelCard[] };
  return data.data;
};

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
    // App attribution for OpenRouter rankings: https://openrouter.ai/docs/app-attribution
    // Categories accept at most 2 recognized values per request and cannot be removed once merged.
    defaultHeaders: {
      'HTTP-Referer': OFFICIAL_URL,
      'X-OpenRouter-Categories': 'personal-agent,general-chat',
      'X-OpenRouter-Title': BRANDING_NAME,
      'X-Title': BRANDING_NAME,
    },
  },
  createVideo: createOpenRouterVideo,
  debug: {
    chatCompletion: () => process.env.DEBUG_OPENROUTER_CHAT_COMPLETION === '1',
  },
  decide: { path: '/systemone', protocol: 'systemone' },
  // OpenRouter has no /images/edits route — editing goes through
  // /images/generations with an `input_references` array. Without this,
  // every reference-image edit fails with a bare `404 Not Found`.
  imageEditMode: 'inputReferences',
  handlePollVideoStatus: async (inferenceId, options) =>
    pollOpenRouterVideoStatus(inferenceId, {
      apiKey: options.apiKey,
      baseURL: options.baseURL || 'https://openrouter.ai/api/v1',
    }),
  models: async () => {
    const [baseModels, decisionModelList] = await Promise.all([
      fetchOpenRouterModels(),
      fetchOpenRouterDecisionModels().catch((error) => {
        console.error('[OpenRouter] Failed to fetch decision models:', error);
        return [];
      }),
    ]);

    if (decisionModelList.length === 0) return baseModels;

    const decisionModels = await processMultiProviderModelList(
      decisionModelList.map((model) => ({
        contextWindowTokens: model.top_provider?.context_length || model.context_length,
        description: model.description,
        displayName: model.name,
        id: model.id,
        // Decision models bill input tokens only.
        pricing: { input: formatPrice(model.pricing.prompt) },
        releasedAt: new Date(model.created * 1000).toISOString().split('T')[0],
        type: 'decision' as const,
      })),
      'openrouter',
    );

    const existingIds = new Set(baseModels.map((m) => m.id));
    return [...baseModels, ...decisionModels.filter((m) => !existingIds.has(m.id))];
  },
  provider: ModelProvider.OpenRouter,
} satisfies OpenAICompatibleFactoryOptions;

export const LobeOpenRouterAI = createOpenAICompatibleRuntime(params);
