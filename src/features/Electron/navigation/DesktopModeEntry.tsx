import type { ActionDropdownMenuItems } from '@/features/ChatInput/ActionBar/components/ActionDropdown';

export interface DesktopModeEntryProps {
  onSelect?: () => void;
  placement?: 'menu' | 'sidebar';
}

export default function DesktopModeEntry(_props: DesktopModeEntryProps) {
  return null;
}

export function useDesktopModeMenuItem(
  _onSelect: () => void,
): ActionDropdownMenuItems[number] | null {
  return null;
}
