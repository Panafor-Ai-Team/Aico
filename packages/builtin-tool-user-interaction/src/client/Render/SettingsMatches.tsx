'use client';

import { Flexbox, Spin, Text } from '@lobehub/ui';
import { useTranslation } from 'react-i18next';

import NavItem from '@/features/NavPanel/components/NavItem';
import { useCategory } from '@/features/Settings/hooks/useCategory';
import { usePersonalSettingsSearchScope } from '@/features/Settings/hooks/useSettingsSearchScope';
import { useSettingsSearch } from '@/features/SettingsSearch/useSettingsSearch';
import { useWorkspaceAwareNavigate } from '@/features/Workspace/useWorkspaceAwareNavigate';
import { isModifierClick } from '@/utils/navigation';

export default function SettingsMatches({ query }: { query: string }) {
  const { t } = useTranslation('setting');
  const navigate = useWorkspaceAwareNavigate();
  const groups = useCategory();
  const scope = usePersonalSettingsSearchScope(groups);
  const { isIndexing, results } = useSettingsSearch(query, scope);

  if (!results.length) {
    if (isIndexing) return <Spin size="small" />;
    return <Text type="secondary">{t('settingsSearch.empty', { keyword: query })}</Text>;
  }

  // Only follow app-generated destinations visible to this user. Keep results out of model context.
  return (
    <Flexbox gap={4}>
      {results.slice(0, 5).map((item) => (
        <NavItem
          description={item.breadcrumb}
          href={item.url}
          icon={item.icon}
          key={item.key}
          title={item.label}
          onClick={(event) => {
            if (!isModifierClick(event)) navigate(item.url, { escape: true });
          }}
        />
      ))}
    </Flexbox>
  );
}
