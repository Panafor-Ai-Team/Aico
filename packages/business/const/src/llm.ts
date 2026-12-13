import { isManagedAutoModelId, MANAGED_PROVIDER_ID } from './managedProvider';

/** Managed defaults must exist in the CVC catalog, including the bundled fallback. */
export const DEFAULT_PROVIDER = MANAGED_PROVIDER_ID;
export const DEFAULT_MODEL = 'glm-5.3-flash';
export const DEFAULT_MINI_MODEL = DEFAULT_MODEL;
export const DEFAULT_MINI_PROVIDER = DEFAULT_PROVIDER;
export const DEFAULT_ONBOARDING_MODEL = DEFAULT_MODEL;
export const DEFAULT_ONBOARDING_PROVIDER = DEFAULT_PROVIDER;
export const DEFAULT_SUB_AGENT_MODEL = 'deepseek-v4.1-flash-1017';

export const DEFAULT_EMBEDDING_PROVIDER = 'openrouter';
export const MANAGED_EMBEDDING_MODEL = 'google/gemini-embedding-2';

export const DEFAULT_CHANNEL_ROUTING_MODEL = DEFAULT_MODEL;
export const DEFAULT_CHANNEL_ROUTING_PROVIDER = DEFAULT_PROVIDER;
// CVC supports chat completions, not the vendor-specific decision endpoint.
export const DEFAULT_BOT_WAKE_ENGINE: 'chat' | 'decision' = 'chat';
export const DEFAULT_BOT_WAKE_MODEL = DEFAULT_MODEL;
export const DEFAULT_BOT_WAKE_PROVIDER = DEFAULT_PROVIDER;

export const DEFAULT_ASR_MODEL = 'gpt-4o-transcribe';
export const DEFAULT_ASR_PROVIDER = DEFAULT_PROVIDER;
export const DEFAULT_REVIEW_PREDICT_MODEL = 'gemini-3.8-flash';
export const DEFAULT_REVIEW_PREDICT_PROVIDER = DEFAULT_PROVIDER;
export const DEFAULT_ACCEPTANCE_DISPUTE_PANEL: { model: string; provider: string }[] = [
  { model: 'claude-sonnet-5', provider: DEFAULT_PROVIDER },
  { model: DEFAULT_REVIEW_PREDICT_MODEL, provider: DEFAULT_PROVIDER },
  { model: DEFAULT_SUB_AGENT_MODEL, provider: DEFAULT_PROVIDER },
];
export const DEFAULT_VERIFY_MODEL = DEFAULT_MODEL;
export const DEFAULT_VERIFY_PROVIDER = DEFAULT_PROVIDER;
export const DEFAULT_VERIFY_PLAN_MODEL = DEFAULT_SUB_AGENT_MODEL;
export const DEFAULT_VERIFY_PLAN_PROVIDER = DEFAULT_PROVIDER;

export const MANAGED_IMAGE_MODEL = 'gpt-image-2';

// Only translate known retired defaults. Unknown ids must still be checked
// against the user's current catalog instead of silently changing their model.
const replacements = new Map([
  ['openai/gpt-4o-mini', DEFAULT_MINI_MODEL],
  ['deepseek/deepseek-chat-v3.1', DEFAULT_SUB_AGENT_MODEL],
  ['deepseek-v4-flash', DEFAULT_SUB_AGENT_MODEL],
  ['deepseek-v4.1-flash', DEFAULT_SUB_AGENT_MODEL],
  ['deepseek-flash', DEFAULT_SUB_AGENT_MODEL],
  ['gpt-4o-mini-transcribe', DEFAULT_ASR_MODEL],
  ['gpt-6-luna:decision', DEFAULT_BOT_WAKE_MODEL],
  ['jev-1.14.0', DEFAULT_CHANNEL_ROUTING_MODEL],
  ['meta/muse-image', MANAGED_IMAGE_MODEL],
  ['openai/gpt-image-2', MANAGED_IMAGE_MODEL],
]);

export const toLiveManagedModelId = (modelId: string): string =>
  isManagedAutoModelId(modelId) ? DEFAULT_MODEL : (replacements.get(modelId) ?? modelId);
