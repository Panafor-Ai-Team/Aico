import type { NavItem } from '@/hooks/useNavLayout';

import type { WorkspaceActionArgs } from '../../types';

const sidebarKeys = {
  generation: 'image',
  library: 'resource',
  marketplace: 'community',
  memory: 'memory',
  projects: 'project',
  search: 'search',
  tasks: 'tasks',
} as const;

export function getWorkspaceShortcut(
  area: Exclude<WorkspaceActionArgs['area'], 'organizations' | 'wallet'>,
  items: NavItem[],
) {
  if (!Object.hasOwn(sidebarKeys, area)) return undefined;
  return items.find(
    (item) => item.key === sidebarKeys[area] && !item.hidden && (item.url || item.onClick),
  );
}
