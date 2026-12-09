'use client';

import { type RouteObject } from 'react-router';

import { createSurfaceSkeleton } from '@/components/Skeleton/Surface';
import { routeMeta } from '@/spa/router/routeMeta';
import { dynamicElement, ErrorBoundary } from '@/utils/router';

const BusinessSurfaceSkeleton = createSurfaceSkeleton('list');

/**
 * Aico personal billing / org surfaces.
 * Platform admin lives on `@aico/control-plane` — not in the customer SPA.
 * Personal-only — never mirrored under `/:workspaceSlug`.
 */
export const BusinessDesktopRoutesWithMainLayout: RouteObject[] = [
  {
    element: dynamicElement(() => import('@/routes/(main)/wallet'), 'Desktop > Wallet'),
    errorElement: <ErrorBoundary />,
    handle: { meta: routeMeta({ Skeleton: BusinessSurfaceSkeleton }) },
    path: 'wallet',
  },
  {
    element: dynamicElement(() => import('@/routes/(main)/org'), 'Desktop > Org'),
    errorElement: <ErrorBoundary />,
    handle: { meta: routeMeta({ Skeleton: BusinessSurfaceSkeleton }) },
    path: 'org',
  },
  {
    element: dynamicElement(
      () => import('@/routes/(main)/org/[orgId]/members'),
      'Desktop > Org > Members',
    ),
    errorElement: <ErrorBoundary />,
    handle: { meta: routeMeta({ Skeleton: BusinessSurfaceSkeleton }) },
    path: 'org/:orgId/members',
  },
  {
    element: dynamicElement(
      () => import('@/routes/(main)/invite/[token]'),
      'Desktop > Invite Accept',
    ),
    errorElement: <ErrorBoundary />,
    handle: { meta: routeMeta({ Skeleton: BusinessSurfaceSkeleton }) },
    path: 'invite/:token',
  },
];

export const BusinessDesktopRoutesWithSettingsLayout: RouteObject[] = [];
export const BusinessDesktopRoutesWithoutMainLayout: RouteObject[] = [];
export const BusinessResourceRoutes: RouteObject[] = [];
