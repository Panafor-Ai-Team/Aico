'use client';

import { cssVar, Flexbox, Icon, Tabs } from '@lobehub/ui';
import isEqual from 'fast-deep-equal';
import {
  AudioLines,
  BoltIcon,
  Grid3x3Icon,
  ImageIcon,
  type LucideIcon,
  MessageSquareTextIcon,
  MicIcon,
  MusicIcon,
  SplitIcon,
  VideoIcon,
} from 'lucide-react';
import { memo, Suspense, useMemo, useState } from 'react';

import AsyncError from '@/components/AsyncError';
import { useIsMobile } from '@/hooks/useIsMobile';
import { aiModelSelectors, useAiInfraStore } from '@/store/aiInfra';

import DisabledModels from './DisabledModels';
import EmptyModels from './EmptyModels';
import EnabledModelList from './EnabledModelList';
import ModelTitle from './ModelTitle';
import { type ProviderSettingsContextValue } from './ProviderSettingsContext';
import { ProviderSettingsContext } from './ProviderSettingsContext';
import SearchResult from './SearchResult';
import SkeletonList from './SkeletonList';
import { type ModelListTabKey, useModelListTabs } from './useModelListTabs';

const TAB_ICONS: Record<ModelListTabKey, LucideIcon> = {
  all: Grid3x3Icon,
  asr: MicIcon,
  chat: MessageSquareTextIcon,
  decision: SplitIcon,
  embedding: BoltIcon,
  image: ImageIcon,
  text2music: MusicIcon,
  tts: AudioLines,
  video: VideoIcon,
};

interface ContentProps {
  id: string;
}

const Content = memo<ContentProps>(({ id }) => {
  const [activeTab, setActiveTab] = useState('all');

  const [isSearching, isEmpty, useFetchAiProviderModels] = useAiInfraStore((s) => [
    !!s.modelSearchKeyword,
    aiModelSelectors.isEmptyAiProviderModelList(s),
    s.useFetchAiProviderModels,
  ]);

  const allModels = useAiInfraStore(aiModelSelectors.filteredAiProviderModelList, isEqual);

  const { isLoading, error, mutate } = useFetchAiProviderModels(id);

  const tabMetas = useModelListTabs(allModels);
  const tabs = useMemo(
    () =>
      tabMetas.map((tab) => ({
        ...tab,
        icon: <Icon icon={TAB_ICONS[tab.key]} size={16} />,
      })),
    [tabMetas],
  );

  // Ensure active tab is available, fallback to 'all' if current tab is hidden
  const currentActiveTab = tabs.some((tab) => tab.key === activeTab) ? activeTab : 'all';

  if (isLoading && isEmpty) return <SkeletonList />;

  // Error before empty: a failed model-list fetch must not render as
  // "no models yet" (EmptyModels) — surface the reason + Retry (ux Read §1.1).
  if (error && isEmpty)
    return <AsyncError error={error} variant={'block'} onRetry={() => mutate()} />;

  if (isSearching) return <SearchResult />;

  return isEmpty ? (
    <EmptyModels provider={id} />
  ) : (
    <Flexbox>
      <Tabs
        activeKey={currentActiveTab}
        items={tabs}
        size="small"
        style={{ marginBottom: 12, marginLeft: -6 }}
        variant="square"
        onChange={setActiveTab}
      />
      <EnabledModelList activeTab={currentActiveTab} />
      <DisabledModels activeTab={currentActiveTab} providerId={id} />
    </Flexbox>
  );
});

interface ModelListProps extends ProviderSettingsContextValue {
  id: string;
}

const ModelList = memo<ModelListProps>(
  ({
    id,
    isManagedPricing,
    showModelFetcher,
    sdkType,
    showAddNewModel,
    showDeployName,
    modelEditable = true,
  }) => {
    const mobile = useIsMobile();

    return (
      <ProviderSettingsContext
        value={{
          isManagedPricing,
          modelEditable,
          sdkType,
          showAddNewModel,
          showDeployName,
          showModelFetcher,
        }}
      >
        <Flexbox
          gap={16}
          paddingInline={mobile ? 12 : 0}
          style={{
            background: mobile ? cssVar.colorBgContainer : undefined,
            paddingBottom: 16,
            paddingTop: 8,
          }}
        >
          <ModelTitle
            provider={id}
            showAddNewModel={showAddNewModel}
            showModelFetcher={showModelFetcher}
          />
          <Suspense fallback={<SkeletonList />}>
            <Content id={id} />
          </Suspense>
        </Flexbox>
      </ProviderSettingsContext>
    );
  },
);

export default ModelList;
