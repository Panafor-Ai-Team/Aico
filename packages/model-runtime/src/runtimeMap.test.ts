// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { LobeTypeSafeAI } from './providers/typesafe';
import { providerRuntimeMap } from './runtimeMap';

vi.mock('./providers/lobehub', () => ({
  LobeHubAI: class LobeHubAI {},
}));

const embed = vi.hoisted(() => vi.fn(async () => [[0.25]]));
vi.mock('./providers/openrouter', () => ({
  LobeOpenRouterAI: class {
    embeddings = embed;
    chat = vi.fn();
    createImage = vi.fn();
    createVideo = vi.fn();
  },
}));

describe('providerRuntimeMap', () => {
  it('exposes only Gemini Embedding 2 on the OpenRouter runtime', async () => {
    const runtime = new providerRuntimeMap.openrouter({ apiKey: 'fixture' });
    expect(runtime).not.toHaveProperty('chat');
    expect(runtime).not.toHaveProperty('createImage');
    expect(runtime).not.toHaveProperty('createVideo');
    await expect(
      runtime.embeddings({ input: 'test', model: 'openai/text-embedding-3-small' }),
    ).rejects.toThrow('google/gemini-embedding-2');
    expect(embed).not.toHaveBeenCalled();
    const payload = { dimensions: 1024, input: 'test', model: 'google/gemini-embedding-2' };
    await expect(runtime.embeddings(payload)).resolves.toEqual([[0.25]]);
    expect(embed).toHaveBeenCalledWith(payload, undefined);
  });

  it('routes the TypeSafe provider through its decision runtime', () => {
    expect(providerRuntimeMap.typesafe).toBe(LobeTypeSafeAI);
  });
});
