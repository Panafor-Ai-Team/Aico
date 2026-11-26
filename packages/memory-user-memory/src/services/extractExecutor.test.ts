import type { LobeChatDatabase } from '@lobechat/database';
import type { GenerateObjectPayload } from '@lobechat/model-runtime';
import { LayersEnum, MemorySourceType } from '@lobechat/types';
import { describe, expect, it, vi } from 'vitest';

import { MemoryExtractionService } from './extractExecutor';

const decision = Object.fromEntries(
  Object.values(LayersEnum).map((layer) => [layer, { reasoning: 'new', shouldExtract: true }]),
);
const layerModels = {
  activity: 'extract',
  context: 'extract',
  experience: 'extract',
  identity: 'extract',
  preference: 'extract',
};
const job = { source: MemorySourceType.ChatTopic, sourceId: 'topic', userId: 'user' };
const options = {
  contextProvider: { buildContext: vi.fn() },
  retrievedContexts: ['conversation shared by all layers'],
};

const setup = (models = layerModels, invalidExperience = false) => {
  const gatekeeper = vi.fn().mockResolvedValue(decision);
  const layerExtractor = vi.fn(async (payload: GenerateObjectPayload) => {
    if (payload.schema?.name === 'memory_layers') {
      return {
        activity: { memories: [] },
        context: { memories: [] },
        experience: { memories: invalidExperience ? [{}] : [] },
        preference: { memories: [] },
      };
    }
    if (payload.schema?.name === 'identity_extraction') return { add: [], remove: [], update: [] };
    return { memories: [] };
  });
  const service = new MemoryExtractionService({
    batchCompatibleLayers: true,
    config: { gateModel: 'decision', layerModels: models },
    db: {} as LobeChatDatabase,
    runtimes: {
      gatekeeper: { generateObject: gatekeeper },
      layerExtractor: { generateObject: layerExtractor },
    },
  });
  return { gatekeeper, layerExtractor, service };
};

describe('batched memory extraction', () => {
  it('analyzes every layer with one gatekeeper, one batch and one identity call', async () => {
    const { gatekeeper, layerExtractor, service } = setup();

    const result = await service.run(job, options);

    expect(gatekeeper).toHaveBeenCalledOnce();
    expect(layerExtractor).toHaveBeenCalledTimes(2);
    expect(layerExtractor).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          { content: 'conversation shared by all layers', role: 'user' },
        ]),
        schema: expect.objectContaining({
          name: 'memory_layers',
          schema: expect.objectContaining({
            required: expect.arrayContaining(['activity', 'context', 'experience', 'preference']),
          }),
        }),
      }),
      { metadata: { trigger: 'memory' } },
    );
    expect(result?.outputs).toMatchObject({
      activity: { data: { memories: [] } },
      context: { data: { memories: [] } },
      experience: { data: { memories: [] } },
      identity: { data: { add: [], remove: [], update: [] } },
      preference: { data: { memories: [] } },
    });
  });

  it('regenerates only the invalid layer of a partial batch', async () => {
    const { layerExtractor, service } = setup(layerModels, true);

    const result = await service.run(job, options);

    expect(layerExtractor.mock.calls.map(([payload]) => payload.schema?.name).sort()).toEqual([
      'experience_extraction',
      'identity_extraction',
      'memory_layers',
    ]);
    expect(result?.outputs.experience).toEqual({ data: { memories: [] } });
  });

  it('preserves per-layer model overrides', async () => {
    const { layerExtractor, service } = setup({ ...layerModels, context: 'custom-model' });

    await service.run(job, options);

    expect(layerExtractor).toHaveBeenCalledTimes(5);
    expect(layerExtractor).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'custom-model',
        schema: expect.objectContaining({ name: 'context_extraction' }),
      }),
      expect.anything(),
    );
  });
});
