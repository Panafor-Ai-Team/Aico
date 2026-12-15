import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useModelListTabs } from './useModelListTabs';

let translations: Record<string, string> = {};
let currentT = (key: string) => translations[key] ?? key;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: currentT }),
}));

describe('useModelListTabs', () => {
  const models = [{ type: 'chat' as const }, { type: 'image' as const }, { type: 'asr' as const }];

  beforeEach(() => {
    translations = {
      'providerModels.tabs.all': 'All',
      'providerModels.tabs.asr': 'ASR',
      'providerModels.tabs.chat': 'Chat',
      'providerModels.tabs.image': 'Image',
    };
    currentT = (key: string) => translations[key] ?? key;
  });

  it('recomputes localized tab labels when t updates while modelCounts stays unchanged', () => {
    const { rerender, result } = renderHook(() => useModelListTabs(models));

    expect(result.current.map((tab) => tab.label)).toEqual([
      'All (3)',
      'Chat (1)',
      'Image (1)',
      'ASR (1)',
    ]);

    // Simulate the lazy `modelProvider` namespace finishing load in Persian.
    translations = {
      'providerModels.tabs.all': 'همه',
      'providerModels.tabs.asr': 'گفتار به متن',
      'providerModels.tabs.chat': 'گفت‌وگو',
      'providerModels.tabs.image': 'تصویر',
    };
    currentT = (key: string) => translations[key] ?? key;

    rerender();

    expect(result.current.map((tab) => tab.label)).toEqual([
      'همه (3)',
      'گفت‌وگو (1)',
      'تصویر (1)',
      'گفتار به متن (1)',
    ]);
  });
});
