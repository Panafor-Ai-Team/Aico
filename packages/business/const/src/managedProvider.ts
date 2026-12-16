import { BRANDING_NAME, BRANDING_PROVIDER } from './branding';

// Both names occur in historical agent configs and key ownership records.
// Only CVC is a generation gateway. OpenRouter supplies Gemini embeddings.
export const MANAGED_PROVIDER_IDS = ['openrouter', 'cheapvibecode'] as const;
export type ManagedProviderId = (typeof MANAGED_PROVIDER_IDS)[number];

export const DEFAULT_MANAGED_PROVIDER_ID = 'cheapvibecode';
export const MANAGED_PROVIDER_ID: ManagedProviderId = DEFAULT_MANAGED_PROVIDER_ID;

export const isManagedProviderId = (provider: string) =>
  provider === 'aico' || (MANAGED_PROVIDER_IDS as readonly string[]).includes(provider);

const AUTO_MODEL_SUFFIX = 'auto';

/** Legacy spellings saved by older agents, topic pins and usage records. */
export const isManagedAutoModelId = (modelId: string | null | undefined): boolean => {
  const id = modelId?.trim().toLowerCase();
  if (!id) return false;
  if (id === AUTO_MODEL_SUFFIX) return true;

  const slash = id.lastIndexOf('/');
  if (slash < 0 || id.slice(slash + 1) !== AUTO_MODEL_SUFFIX) return false;

  const prefix = id.slice(0, slash);
  return (
    prefix === 'aico' ||
    prefix === BRANDING_NAME.trim().toLowerCase() ||
    (MANAGED_PROVIDER_IDS as readonly string[]).includes(prefix)
  );
};

// CVC publishes bare model ids. Namespaced ids in a stored snapshot
// belong to the previous gateway and must never be offered for generation.
export const isCvcModelId = (id: string) => !!id && !id.includes('/') && !isManagedAutoModelId(id);

// Scope aliases such as bare "auto" to our own catalog. A custom provider
// can legitimately publish a model under that name.
export const isRetiredManagedModel = (provider: string, model: string) =>
  (provider === BRANDING_PROVIDER || isManagedProviderId(provider)) && isManagedAutoModelId(model);

/** Preserve the first appearance of each developer and the feed order within it. */
export const groupModelsByCompany = <T>(
  models: T[],
  companyOf: (model: T) => string | undefined,
  sortLast?: (model: T) => boolean,
): T[] => {
  const groups = new Map<string | undefined, T[]>();
  for (const model of models) {
    const company = companyOf(model);
    const group = groups.get(company);
    if (group) group.push(model);
    else groups.set(company, [model]);
  }
  return [...groups.values()].flatMap((group) =>
    sortLast ? group.sort((a, b) => Number(sortLast(a)) - Number(sortLast(b))) : group,
  );
};
