import type { EnabledAiModel } from 'model-bank';

import type { EnabledProviderWithModels } from '@/types/aiProvider';

import type { ModelVerificationStatus, VerifiedWorkspaceModel } from './types';

/**
 * Collects verified, active chat models available in the user's current
 * workspace from `useAiInfraStore` runtime state. Never fabricates or
 * hardcodes model IDs — obeys D-007 workspace verification boundaries.
 */
export const collectVerifiedWorkspaceChatModels = (
  enabledChatModelList: readonly EnabledProviderWithModels[] | undefined,
  enabledAiModels: readonly EnabledAiModel[] | undefined,
): VerifiedWorkspaceModel[] => {
  const seen = new Set<string>();
  const models: VerifiedWorkspaceModel[] = [];

  for (const provider of enabledChatModelList ?? []) {
    for (const item of provider.children ?? []) {
      const key = `${provider.id}:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);

      models.push({
        displayName: item.displayName?.trim() || item.id,
        id: item.id,
        providerId: provider.id,
        supportsReasoning: Boolean(item.abilities?.reasoning),
        supportsVision: Boolean(item.abilities?.vision),
      });
    }
  }

  if (models.length > 0) return models;

  // Fallback to flat enabledAiModels if the grouped list has not projected yet.
  for (const item of enabledAiModels ?? []) {
    if (item.type !== 'chat') continue;
    const key = `${item.providerId}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    models.push({
      displayName: item.displayName?.trim() || item.id,
      id: item.id,
      providerId: item.providerId,
      supportsReasoning: Boolean(item.abilities?.reasoning),
      supportsVision: Boolean(item.abilities?.vision),
    });
  }

  return models;
};

/**
 * Picks a model from the verified workspace list, honoring an optional default
 * `(model, provider)` pair when it is actively enabled in the workspace.
 */
export const pickPrimaryWorkspaceModel = (
  verifiedModels: readonly VerifiedWorkspaceModel[],
  preferredModel?: string,
  preferredProvider?: string,
): VerifiedWorkspaceModel | undefined => {
  if (verifiedModels.length === 0) return undefined;

  if (preferredModel) {
    const exact = verifiedModels.find(
      (m) => m.id === preferredModel && (!preferredProvider || m.providerId === preferredProvider),
    );
    if (exact) return exact;

    const byId = verifiedModels.find((m) => m.id === preferredModel);
    if (byId) return byId;
  }

  return verifiedModels[0];
};

/**
 * Verifies an AI-proposed model ID strictly against the user's live authorized
 * workspace chat models.
 * - Exact match -> `verified`
 * - Proposed model missing/unauthorized, but another verified chat model exists -> `fallback_verified`
 * - Zero verified chat models in workspace -> `unverified` (never invent a model!)
 */
export const verifyRecommendedWorkspaceModel = (
  proposedModelId: string | undefined,
  verifiedModels: readonly VerifiedWorkspaceModel[],
  preferredModel?: string,
  preferredProvider?: string,
): {
  model?: VerifiedWorkspaceModel;
  status: ModelVerificationStatus;
} => {
  if (verifiedModels.length === 0) {
    return { status: 'unverified' };
  }

  const trimmed = proposedModelId?.trim();
  if (trimmed) {
    const lower = trimmed.toLowerCase();
    const matched = verifiedModels.find(
      (m) => m.id.toLowerCase() === lower || m.displayName.toLowerCase() === lower,
    );
    if (matched) {
      return { model: matched, status: 'verified' };
    }
  }

  const fallback = pickPrimaryWorkspaceModel(verifiedModels, preferredModel, preferredProvider);
  if (!fallback) {
    return { status: 'unverified' };
  }

  return {
    model: fallback,
    status: trimmed ? 'fallback_verified' : 'verified',
  };
};
