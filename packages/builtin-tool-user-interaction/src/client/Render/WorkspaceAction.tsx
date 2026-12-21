'use client';

import { Button } from '@lobehub/ui';
import { useTranslation } from 'react-i18next';

import { useWorkspaceAwareNavigate } from '@/features/Workspace/useWorkspaceAwareNavigate';
import { useNavLayout } from '@/hooks/useNavLayout';

import type { WorkspaceActionArgs } from '../../types';
import { getWorkspaceShortcut } from './workspaceShortcut';

export default function WorkspaceAction({ area }: WorkspaceActionArgs) {
  const { t } = useTranslation('aico');
  const navigate = useWorkspaceAwareNavigate();
  const { topNavItems, bottomMenuItems } = useNavLayout();

  if (area === 'wallet' || area === 'organizations') {
    const wallet = area === 'wallet';
    return (
      <Button onClick={() => navigate(wallet ? '/wallet' : '/org', { escape: true })}>
        {wallet ? t('wallet.title') : t('org.title')}
      </Button>
    );
  }
  const item = getWorkspaceShortcut(area, [...topNavItems, ...bottomMenuItems]);
  if (!item) return null;
  const { title, url, onClick } = item;
  return <Button onClick={() => (url ? navigate(url) : onClick?.())}>{title}</Button>;
}
