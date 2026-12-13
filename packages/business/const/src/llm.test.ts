import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_ACCEPTANCE_DISPUTE_PANEL,
  DEFAULT_ASR_MODEL,
  DEFAULT_ASR_PROVIDER,
  DEFAULT_BOT_WAKE_ENGINE,
  DEFAULT_BOT_WAKE_PROVIDER,
  DEFAULT_EMBEDDING_PROVIDER,
  DEFAULT_MODEL,
  DEFAULT_ONBOARDING_MODEL,
  DEFAULT_PROVIDER,
  DEFAULT_REVIEW_PREDICT_PROVIDER,
  DEFAULT_SUB_AGENT_MODEL,
  DEFAULT_VERIFY_PLAN_PROVIDER,
  DEFAULT_VERIFY_PROVIDER,
  toLiveManagedModelId,
} from './llm';

describe('managed model selection', () => {
  it('keeps generation on CVC and reserves OpenRouter for Gemini Embedding 2', () => {
    expect(DEFAULT_PROVIDER).toBe('cheapvibecode');
    expect(DEFAULT_MODEL).toBe('glm-5.3-flash');
    expect(DEFAULT_ONBOARDING_MODEL).toBe(DEFAULT_MODEL);
    expect(DEFAULT_SUB_AGENT_MODEL).toBe('deepseek-v4.1-flash-1017');
    expect(DEFAULT_ASR_MODEL).toBe('gpt-4o-transcribe');
    expect(DEFAULT_BOT_WAKE_ENGINE).toBe('chat');
    for (const provider of [
      DEFAULT_ASR_PROVIDER,
      DEFAULT_BOT_WAKE_PROVIDER,
      DEFAULT_REVIEW_PREDICT_PROVIDER,
      DEFAULT_VERIFY_PROVIDER,
      DEFAULT_VERIFY_PLAN_PROVIDER,
      ...DEFAULT_ACCEPTANCE_DISPUTE_PANEL.map((item) => item.provider),
    ])
      expect(provider).toBe('cheapvibecode');
    expect(DEFAULT_EMBEDDING_PROVIDER).toBe('openrouter');
  });

  it('cannot switch managed generation back to OpenRouter with an old deployment setting', async () => {
    vi.stubEnv('AICO_MANAGED_PROVIDER', 'openrouter');
    try {
      vi.resetModules();
      expect((await import('./managedProvider')).MANAGED_PROVIDER_ID).toBe('cheapvibecode');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it.each([
    ['openrouter/auto', 'glm-5.3-flash'],
    ['aico/auto', 'glm-5.3-flash'],
    ['  AUTO ', 'glm-5.3-flash'],
    ['cheapvibecode/auto', 'glm-5.3-flash'],
    ['openai/gpt-4o-mini', 'glm-5.3-flash'],
    ['deepseek/deepseek-chat-v3.1', 'deepseek-v4.1-flash-1017'],
    ['deepseek-v4-flash', 'deepseek-v4.1-flash-1017'],
    ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-1017'],
    ['openai/gpt-image-2', 'gpt-image-2'],
    ['meta/muse-image', 'gpt-image-2'],
    ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe'],
    ['glm-5.3-flash', 'glm-5.3-flash'],
    ['claude-opus-5-5', 'claude-opus-5-5'],
    ['google/gemini-embedding-2', 'google/gemini-embedding-2'],
    ['someoneelse/auto', 'someoneelse/auto'],
  ])('resolves %s to %s', (model, replacement) => {
    expect(toLiveManagedModelId(model)).toBe(replacement);
  });
});
