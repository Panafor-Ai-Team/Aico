import type { GenericItemType } from '@lobehub/ui';

type TabContextMenuLabelKey =
  | 'tab.closeCurrentTab'
  | 'tab.closeLeftTabs'
  | 'tab.closeOtherTabs'
  | 'tab.closeRightTabs'
  | 'tab.closeSplitView'
  | 'tab.openInSplitView'
  | 'tab.pin'
  | 'tab.unpin';

interface TabContextMenuParams {
  id: string;
  index: number;
  inSplitView: boolean;
  isRtl: boolean;
  onClose: (id: string) => void;
  onCloseLeft: (id: string) => void;
  onCloseOthers: (id: string) => void;
  onCloseRight: (id: string) => void;
  onCloseSplitView: () => void;
  onOpenInSplitView: (id: string) => void;
  onTogglePin: (id: string) => void;
  pinned: boolean;
  pinnedCount: number;
  splitViewEnabled: boolean;
  t: (key: TabContextMenuLabelKey) => string;
  totalCount: number;
}

// Pinned tabs lead the stored list and survive a bulk close. The store acts on list
// order, while the menu names the physical side of the tab on screen.
export const buildTabContextMenuItems = ({
  id,
  index,
  inSplitView,
  isRtl,
  onClose,
  onCloseLeft,
  onCloseOthers,
  onCloseRight,
  onCloseSplitView,
  onOpenInSplitView,
  onTogglePin,
  pinned,
  pinnedCount,
  splitViewEnabled,
  t,
  totalCount,
}: TabContextMenuParams): GenericItemType[] => {
  const closableBefore = Math.max(0, index - pinnedCount);
  const closableAfter = Math.max(0, totalCount - Math.max(index + 1, pinnedCount));
  const closableOthers = totalCount - pinnedCount - (pinned ? 0 : 1);

  return [
    {
      key: 'togglePin',
      label: pinned ? t('tab.unpin') : t('tab.pin'),
      onClick: () => onTogglePin(id),
    },
    splitViewEnabled || inSplitView
      ? {
          key: inSplitView ? 'closeSplitView' : 'openInSplitView',
          label: t(inSplitView ? 'tab.closeSplitView' : 'tab.openInSplitView'),
          onClick: () => (inSplitView ? onCloseSplitView() : onOpenInSplitView(id)),
        }
      : null,
    { type: 'divider' },
    {
      disabled: totalCount === 1,
      key: 'closeCurrentTab',
      label: t('tab.closeCurrentTab'),
      onClick: () => onClose(id),
    },
    {
      disabled: closableOthers <= 0,
      key: 'closeOtherTabs',
      label: t('tab.closeOtherTabs'),
      onClick: () => onCloseOthers(id),
    },
    { type: 'divider' },
    {
      disabled: (isRtl ? closableAfter : closableBefore) === 0,
      key: 'closeLeftTabs',
      label: t('tab.closeLeftTabs'),
      onClick: () => (isRtl ? onCloseRight : onCloseLeft)(id),
    },
    {
      disabled: (isRtl ? closableBefore : closableAfter) === 0,
      key: 'closeRightTabs',
      label: t('tab.closeRightTabs'),
      onClick: () => (isRtl ? onCloseLeft : onCloseRight)(id),
    },
  ];
};
