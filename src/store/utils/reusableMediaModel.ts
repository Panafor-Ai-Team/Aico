import {
  DEFAULT_PROVIDER,
  isManagedProviderId,
  toLiveManagedModelId,
} from '@lobechat/business-const';
import type { EnabledProviderWithModels } from 'model-bank';

export type MediaProviders = Pick<EnabledProviderWithModels, 'id' | 'children'>[];

/** Old batches can store an OpenRouter slot or a vendor-prefixed generator ID. */
export const reusableMediaModel = (model: string, provider: string, list: MediaProviders) => {
  const managed = isManagedProviderId(provider);
  const target = managed ? DEFAULT_PROVIDER : provider;
  const id = managed ? toLiveManagedModelId(model) : model;
  const group = list.find((item) => item.id === target);
  if (!group?.children.some((item) => item.id === id)) return;
  return { model: id, provider: target };
};
