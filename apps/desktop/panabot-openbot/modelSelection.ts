import type { PanabotModel } from '../src/common/panabot/contracts';
import type { ModelSelection } from './ModelPicker';

const PREFERRED_DEFAULT_MODEL_ID = 'glm-5.3-flash';

export function pickAvailableModel(models: readonly PanabotModel[]): PanabotModel | undefined {
  return models.find((item) => item.id === PREFERRED_DEFAULT_MODEL_ID) ?? models[0];
}

export function resolveAvailableModelSelection(
  current: ModelSelection | undefined,
  models: readonly PanabotModel[],
): ModelSelection | undefined {
  if (models.length === 0) return current;
  if (current?.model && models.some((item) => item.id === current.model)) return current;

  const fallback = pickAvailableModel(models);
  if (!fallback) return current;

  return {
    model: fallback.id,
    reasoningEffort:
      current?.reasoningEffort && fallback.reasoningEfforts?.includes(current.reasoningEffort)
        ? current.reasoningEffort
        : undefined,
  };
}
