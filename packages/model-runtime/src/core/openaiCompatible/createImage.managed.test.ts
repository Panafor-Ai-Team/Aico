// @vitest-environment node
import type OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';

import { createOpenAICompatibleImage } from './createImage';

describe('CVC image pricing', () => {
  it.each([
    'gpt-image-2',
    'gpt-image-2.5-flare',
    'gpt-image-2.5-sunburst',
    'gpt-image-2.6-flare',
    'gpt-image-2.6-sunburst',
  ])(
    'prices a CVC %s output at the same per-image rate with and without token counts',
    async (model) => {
      const generate = vi.fn();
      const mockClient = { images: { generate } } as unknown as OpenAI;
      for (const usage of [
        undefined,
        {
          input_tokens: 20,
          input_tokens_details: { image_tokens: 0, text_tokens: 20 },
          output_tokens: 1000,
          total_tokens: 1020,
        },
      ]) {
        generate.mockResolvedValue({
          created: 1,
          data: [{ url: 'https://example.com/image.png' }],
          usage,
        });
        const result = await createOpenAICompatibleImage(
          mockClient,
          { model, params: { prompt: 'bird' } },
          'cheapvibecode',
        );
        expect(result.modelUsage?.cost).toBeCloseTo(0.006, 6);
        if (usage) expect(result.modelUsage?.totalTokens).toBe(1020);
      }
    },
  );
});
