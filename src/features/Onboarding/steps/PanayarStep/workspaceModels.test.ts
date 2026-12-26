import { describe, expect, it } from 'vitest';

import {
  collectVerifiedWorkspaceChatModels,
  verifyRecommendedWorkspaceModel,
} from './workspaceModels';

describe('workspaceModels', () => {
  it('collects unique chat models from enabledChatModelList', () => {
    const models = collectVerifiedWorkspaceChatModels(
      [
        {
          children: [
            { abilities: { reasoning: true }, displayName: 'GPT-4.1 mini', id: 'gpt-4.1-mini' },
            { abilities: { vision: true }, displayName: 'Gemini 2.5 Flash', id: 'gemini-2.5-flash' },
          ],
          id: 'official',
          name: 'PanaChat',
        } as any,
      ],
      undefined,
    );

    expect(models).toHaveLength(2);
    expect(models[0]).toMatchObject({
      displayName: 'GPT-4.1 mini',
      id: 'gpt-4.1-mini',
      providerId: 'official',
      supportsReasoning: true,
    });
  });

  it('returns verified when proposed model exists in the active workspace allowlist', () => {
    const verifiedModels = [
      {
        displayName: 'GPT-4.1 mini',
        id: 'gpt-4.1-mini',
        providerId: 'official',
        supportsReasoning: false,
        supportsVision: false,
      },
    ];

    const res = verifyRecommendedWorkspaceModel('gpt-4.1-mini', verifiedModels);
    expect(res.status).toBe('verified');
    expect(res.model?.id).toBe('gpt-4.1-mini');
  });

  it('falls back to a verified workspace model when an unavailable model was proposed', () => {
    const verifiedModels = [
      {
        displayName: 'Gemini 2.5 Flash',
        id: 'gemini-2.5-flash',
        providerId: 'official',
        supportsReasoning: false,
        supportsVision: true,
      },
    ];

    const res = verifyRecommendedWorkspaceModel('unauthorized-model-x', verifiedModels);
    expect(res.status).toBe('fallback_verified');
    expect(res.model?.id).toBe('gemini-2.5-flash');
  });

  it('returns unverified without inventing a model when workspace has zero active chat models', () => {
    const res = verifyRecommendedWorkspaceModel('gpt-4.1-mini', []);
    expect(res.status).toBe('unverified');
    expect(res.model).toBeUndefined();
  });
});
