import type { ImageGenerationModelSummary } from '@lobechat/builtin-tool-image-generation';
import { ImageGenerationIdentifier } from '@lobechat/builtin-tool-image-generation';
import { ImageGenerationExecutionRuntime } from '@lobechat/builtin-tool-image-generation/executionRuntime';
import { BRANDING_NAME, MANAGED_PROVIDER_IDS } from '@lobechat/business-const';
import type { AiProviderModelListItem } from 'model-bank';

import { AicoBillingModel } from '@/database/models/aicoBilling';
import { aiModelRouter } from '@/server/routers/lambda/aiModel';
import { aiProviderRouter } from '@/server/routers/lambda/aiProvider';
import { generationRouter } from '@/server/routers/lambda/generation';
import { generationTopicRouter } from '@/server/routers/lambda/generationTopic';
import { imageRouter } from '@/server/routers/lambda/image';
import { resolvePreferredGenerationBilling } from '@/server/services/aico/generationBilling';
import { filterHiddenProviderModels } from '@/utils/aiProvider';

import { buildToolSpendOrigin } from './spendOrigin';
import { type ServerRuntimeRegistration } from './types';

/**
 * Same provider surface as Create → Image (`filterAicoManagedProviders`):
 * wallet-backed managed providers only.
 */
const isCreatePageImageProvider = (providerId: string) =>
  providerId === 'aico' || (MANAGED_PROVIDER_IDS as readonly string[]).includes(providerId);

const brandProviderName = (id: string, name?: string) =>
  isCreatePageImageProvider(id) ? BRANDING_NAME : name || id;

const normalizeModel = (model: AiProviderModelListItem): ImageGenerationModelSummary => ({
  description: model.description,
  displayName: model.displayName,
  id: model.id,
  parameters: model.parameters,
  pricing: model.pricing,
  releasedAt: model.releasedAt,
});

export const imageGenerationRuntime: ServerRuntimeRegistration = {
  factory: async (context) => {
    if (!context.userId) {
      throw new Error('userId is required for Image Generation tool execution');
    }
    if (!context.serverDB) {
      throw new Error('serverDB is required for Image Generation tool execution');
    }

    const callerContext = {
      clientIp: context.clientIp,
      spendOrigin: buildToolSpendOrigin(context),
      userId: context.userId,
      workspaceId: context.workspaceId,
    };
    const aiModelCaller = aiModelRouter.createCaller(callerContext);
    const aiProviderCaller = aiProviderRouter.createCaller(callerContext);
    const generationCaller = generationRouter.createCaller(callerContext);
    const generationTopicCaller = generationTopicRouter.createCaller(callerContext);
    const imageCaller = imageRouter.createCaller(callerContext);
    const billingModel = new AicoBillingModel(context.serverDB);
    const aicoBilling =
      context.aicoBilling ??
      (await resolvePreferredGenerationBilling(
        (userId) => billingModel.getOrCreateUserWallet(userId),
        context.userId,
      ));

    return new ImageGenerationExecutionRuntime({
      createGenerationTopic: (type, title) =>
        generationTopicCaller.createTopic({
          title,
          type,
          ...(context.agentVisibility === 'private' || context.agentVisibility === 'public'
            ? { visibility: context.agentVisibility }
            : {}),
        }),
      // Same lambda as Create → Image (`imageService.createImage` → image.createImage).
      createImage: (payload) => imageCaller.createImage({ ...payload, aicoBilling }),
      getGenerationStatus: async ({ asyncTaskId, generationId }) => {
        const result = await generationCaller.getGenerationStatus({ asyncTaskId, generationId });
        return {
          ...result,
          asyncTaskId,
          generationId,
        };
      },
      listImageModels: async ({ provider, limit }) => {
        const runtimeState = await aiProviderCaller.getAiProviderRuntimeState({});
        const enabledProviders = (
          provider
            ? runtimeState.enabledImageAiProviders.filter((item) => item.id === provider)
            : runtimeState.enabledImageAiProviders
        ).filter((item) => isCreatePageImageProvider(item.id));
        const providers = await Promise.all(
          enabledProviders.map(async (item) => {
            /**
             * Hidden models must be removed before applying the caller's limit, otherwise they
             * consume result slots and can make a provider appear empty despite later visible models.
             */
            const hasHiddenModels = runtimeState.hiddenBuiltinModels?.some(
              (model) => model.providerId === item.id,
            );
            const models = await aiModelCaller.getAiProviderModelList({
              enabled: true,
              id: item.id,
              limit: hasHiddenModels ? undefined : limit,
              type: 'image',
            });
            const visibleModels = filterHiddenProviderModels(
              models,
              item.id,
              runtimeState.hiddenBuiltinModels,
            );
            const limitedModels =
              typeof limit === 'number' ? visibleModels.slice(0, limit) : visibleModels;

            return {
              id: item.id,
              models: limitedModels.map(normalizeModel),
              name: brandProviderName(item.id, item.name),
            };
          }),
        );
        const nonEmptyProviders = providers.filter((item) => item.models.length > 0);

        return {
          providers: nonEmptyProviders,
          totalModels: nonEmptyProviders.reduce((sum, item) => sum + item.models.length, 0),
        };
      },
    });
  },
  identifier: ImageGenerationIdentifier,
};
