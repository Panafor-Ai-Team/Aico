import { Tabs } from '@lobehub/ui';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';

import { orgStyles } from './styles';

export const useWorkspaceTab = (
  name: 'membersTab' | 'teamTab' | 'financeTab' | 'settingsTab',
  fallback: string,
) => {
  const [params, setParams] = useSearchParams();
  return [
    params.get(name) ?? fallback,
    (tab: string) => {
      const next = new URLSearchParams(params);
      if (tab === fallback) next.delete(name);
      else next.set(name, tab);
      setParams(next);
    },
  ] as const;
};

export const WorkspaceTabs = ({
  activeKey,
  items,
  onChange,
}: {
  activeKey: string;
  items: { key: string; label: ReactNode }[];
  onChange: (tab: string) => void;
}) => (
  <div className={orgStyles.tabsBar}>
    <Tabs
      activeKey={activeKey}
      items={items}
      style={{ minWidth: 'max-content' }}
      variant="square"
      onChange={onChange}
    />
  </div>
);
