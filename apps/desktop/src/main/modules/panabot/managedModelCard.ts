import { normalizeModelDisplayName } from '@lobechat/const/modelDisplayName';

import type { PanabotModel, PanabotReasoningEffort } from '~common/panabot/contracts';

export interface CatalogModelRow {
  contextWindowTokens?: number | null;
  description?: string | null;
  displayName?: string | null;
  id: string;
  pricing?: {
    currency?: NonNullable<PanabotModel['pricing']>['currency'];
    units: Array<{ name?: string; rate: number } | null | undefined>;
  } | null;
  settings?: {
    reasoningEffort?: {
      levels?: PanabotReasoningEffort[];
    };
  } | null;
}

export const formatManagedPanabotModel = (row: CatalogModelRow, provider: string): PanabotModel => {
  const input = row.pricing?.units.find((unit) => unit?.name === 'textInput')?.rate;
  const output = row.pricing?.units.find((unit) => unit?.name === 'textOutput')?.rate;
  const trimmedName = row.displayName?.trim();

  return {
    ...(row.contextWindowTokens &&
      row.contextWindowTokens > 0 && {
        contextWindowTokens: row.contextWindowTokens,
      }),
    description: row.description?.trim().replaceAll(/\s+/g, ' '),
    id: row.id,
    label: trimmedName ? normalizeModelDisplayName(trimmedName) : row.id,
    ...(row.pricing &&
      (input !== undefined || output !== undefined) && {
        pricing: { currency: row.pricing.currency, input, output },
      }),
    provider,
    ...(row.settings?.reasoningEffort?.levels?.length && {
      reasoningEfforts: row.settings.reasoningEffort.levels,
    }),
  };
};
