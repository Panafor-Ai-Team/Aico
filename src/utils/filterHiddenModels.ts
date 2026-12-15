import {
  DEFAULT_EMBEDDING_PROVIDER,
  isRetiredManagedModel,
  MANAGED_EMBEDDING_MODEL,
} from '@lobechat/business-const';

type ProviderWithModelsLike = {
  children: { id: string }[];
  id: string;
};

/**
 * Drop the models `isHidden` leaves out, and any provider left without a model.
 * Returns the list unchanged (same reference) when nothing is hidden.
 */
export const filterHiddenModels = <T extends ProviderWithModelsLike>(
  enabledList: T[],
  isHidden?: (modelId: string, providerId: string) => boolean,
): T[] => {
  if (!isHidden) return enabledList;

  let changed = false;
  const filtered = enabledList.flatMap((provider) => {
    const children = provider.children.filter((model) => !isHidden(model.id, provider.id));
    if (children.length === provider.children.length) return [provider];

    changed = true;
    return children.length > 0 ? [{ ...provider, children }] : [];
  });

  return changed ? filtered : enabledList;
};

/** Cached and host-supplied lists can still contain retired generation models. */
export const filterRetiredManagedModels = <T extends ProviderWithModelsLike>(list: T[]): T[] =>
  filterHiddenModels(list, (model, provider) =>
    provider === DEFAULT_EMBEDDING_PROVIDER
      ? model !== MANAGED_EMBEDDING_MODEL
      : isRetiredManagedModel(provider, model),
  );
