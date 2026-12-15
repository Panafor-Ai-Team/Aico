import { Icon } from '@lobehub/ui';
import { Building2, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { type MenuProps } from '@/components/Menu';
import { useWorkspaceAwareNavigate } from '@/features/Workspace/useWorkspaceAwareNavigate';

/**
 * Aico billing / org surfaces in the user avatar menu.
 * Personal-only routes (`/wallet`, `/org`) — never workspace-prefixed.
 * Platform admin is a separate control-plane app (`@aico/control-plane`).
 */
export default function useBusinessMenuItems(isSignin: boolean | undefined): MenuProps['items'] {
  const { t } = useTranslation('aico');
  const navigate = useWorkspaceAwareNavigate();

  if (!isSignin) return [];

  // Navigate from the row's `onClick` (matching `useMenu.tsx`) instead of wrapping
  // the label in a link: `ListRow` renders a `<button>`, so a link only covers the
  // label text and clicks on the icon or row padding close the menu without navigating.
  return [
    { type: 'divider' },
    {
      icon: <Icon icon={Wallet} />,
      key: 'aico-wallet',
      label: t('nav.wallet'),
      onClick: () => navigate('/wallet', { escape: true }),
    },
    {
      icon: <Icon icon={Building2} />,
      key: 'aico-org',
      label: t('nav.org'),
      onClick: () => navigate('/org', { escape: true }),
    },
  ];
}
