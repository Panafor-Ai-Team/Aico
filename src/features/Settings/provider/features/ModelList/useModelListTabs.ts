import type { AiProviderModelListItem } from 'model-bank';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

export type ModelListTabKey =
  'all' | 'asr' | 'chat' | 'decision' | 'embedding' | 'image' | 'text2music' | 'tts' | 'video';

export interface ModelListTabMeta {
  count: number;
  key: ModelListTabKey;
  label: string;
}

const TAB_KEYS: readonly ModelListTabKey[] = [
  'all',
  'chat',
  'image',
  'video',
  'embedding',
  'asr',
  'tts',
  'text2music',
  'decision',
];

const formatTabLabel = (baseLabel: string, count: number) =>
  count > 0 ? `${baseLabel} (${count})` : baseLabel;

export const useModelListTabs = (
  allModels: ReadonlyArray<Pick<AiProviderModelListItem, 'type'>>,
): ModelListTabMeta[] => {
  const { t } = useTranslation(['modelProvider', 'common']);

  const modelCounts = useMemo(() => {
    const counts: Record<ModelListTabKey, number> = {
      all: allModels.length,
      asr: 0,
      chat: 0,
      decision: 0,
      embedding: 0,
      image: 0,
      text2music: 0,
      tts: 0,
      video: 0,
    };

    allModels.forEach((model) => {
      const type = model.type;
      if (type && Object.prototype.hasOwnProperty.call(counts, type)) {
        counts[type as ModelListTabKey]++;
      }
    });

    return counts;
  }, [allModels]);

  return useMemo(
    () =>
      TAB_KEYS.map((key) => ({
        count: modelCounts[key],
        key,
        label: formatTabLabel(t(`providerModels.tabs.${key}`), modelCounts[key]),
      })).filter((tab) => tab.key === 'all' || tab.count > 0),
    [modelCounts, t],
  );
};
