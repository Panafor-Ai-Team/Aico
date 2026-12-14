import { usePublishDynamicRouteMeta } from '@/features/RouteMeta/usePublishDynamicRouteMeta';
import type { DynamicRouteMetaProps } from '@/spa/router/routeMeta';

import { useChangelogPost } from './useChangelogPost';

export const ChangelogPostMeta = ({ onResolve, params }: DynamicRouteMetaProps) => {
  const { data } = useChangelogPost(params.id);
  usePublishDynamicRouteMeta({ title: data?.rawTitle || data?.title }, onResolve);
  return null;
};
