import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import type { DynamicRouteMetaProps } from '@/spa/router/routeMeta';

export function PanabotRouteTitle({ onResolve }: DynamicRouteMetaProps) {
  const { ready, t } = useTranslation('panabot');
  useEffect(() => {
    if (ready) onResolve({ title: t('title') });
  }, [onResolve, ready, t]);
  return null;
}
