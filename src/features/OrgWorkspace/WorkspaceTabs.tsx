import { Tabs } from '@lobehub/ui';
import { useSearchParams } from 'react-router';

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
  items: { key: string; label: string }[];
  onChange: (tab: string) => void;
}) => (
  <div style={{ overflowX: 'auto', minWidth: 0 }}>
    <Tabs
      activeKey={activeKey}
      items={items}
      style={{ minWidth: 'max-content' }}
      onChange={onChange}
    />
  </div>
);
