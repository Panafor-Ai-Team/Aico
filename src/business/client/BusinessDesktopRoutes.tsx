'use client';

import { type RouteObject } from 'react-router';

import { createSurfaceSkeleton } from '@/components/Skeleton/Surface';
import { usePublishDynamicRouteMeta } from '@/features/RouteMeta/usePublishDynamicRouteMeta';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { type DynamicRouteMetaProps, routeMeta } from '@/spa/router/routeMeta';
import { dynamicElement, ErrorBoundary } from '@/utils/router';

const MembersMeta = ({ onResolve, params }: DynamicRouteMetaProps) => {
  const { data } = useClientDataSWR('aico-org-mine', () =>
    lambdaClient.organization.getMine.query(),
  );
  const org = data?.find((item) => item.id === params.orgId);
  usePublishDynamicRouteMeta({ title: org?.name }, onResolve);
  return null;
};

const InvitationMeta = ({ onResolve, params }: DynamicRouteMetaProps) => {
  const token = params.token;
  const { data } = useClientDataSWR(token ? ['aico-invite-preview', token] : null, () =>
    lambdaClient.organization.getInvitePreview.query({ token: token! }),
  );
  usePublishDynamicRouteMeta({ title: data?.orgName }, onResolve);
  return null;
};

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
    handle: {
      meta: routeMeta({ Skeleton: BusinessSurfaceSkeleton, titleKey: 'navigation.wallet' }),
    },
    path: 'wallet',
  },
  {
    element: dynamicElement(() => import('@/routes/(main)/org'), 'Desktop > Org'),
    errorElement: <ErrorBoundary />,
    handle: {
      meta: routeMeta({ Skeleton: BusinessSurfaceSkeleton, titleKey: 'navigation.organizations' }),
    },
    path: 'org',
  },
  {
    element: dynamicElement(
      () => import('@/routes/(main)/org/[orgId]/me'),
      'Desktop > Org > My quota',
    ),
    errorElement: <ErrorBoundary />,
    handle: {
      meta: routeMeta({
        Skeleton: BusinessSurfaceSkeleton,
        titleKey: 'navigation.organizations',
        DynamicMeta: MembersMeta,
      }),
    },
    path: 'org/:orgId/me',
  },
  {
    element: dynamicElement(
      () => import('@/routes/(main)/org/[orgId]/members'),
      'Desktop > Org > Members',
    ),
    errorElement: <ErrorBoundary />,
    handle: {
      meta: routeMeta({
        Skeleton: BusinessSurfaceSkeleton,
        titleKey: 'navigation.organizationMembers',
        DynamicMeta: MembersMeta,
      }),
    },
    path: 'org/:orgId/members',
  },
  ...[
    'org/:orgId/overview',
    'org/:orgId/ai-manager',
    'org/:orgId/teams',
    'org/:orgId/teams/:teamId',
    'org/:orgId/members/:memberId',
    'org/:orgId/assistants',
    'org/:orgId/finance',
    'org/:orgId/settings',
  ].map((path) => ({
    element: dynamicElement(
      () => import('@/routes/(main)/org/[orgId]'),
      'Desktop > Org > Workspace',
    ),
    errorElement: <ErrorBoundary />,
    handle: {
      meta: routeMeta({
        Skeleton: BusinessSurfaceSkeleton,
        DynamicMeta: MembersMeta,
        titleKey: 'navigation.organizations',
      }),
    },
    path,
  })),
  {
    element: dynamicElement(
      () => import('@/routes/(main)/invite/[token]'),
      'Desktop > Invite Accept',
    ),
    errorElement: <ErrorBoundary />,
    handle: {
      meta: routeMeta({
        Skeleton: BusinessSurfaceSkeleton,
        titleKey: 'navigation.organizationInvite',
        DynamicMeta: InvitationMeta,
      }),
    },
    path: 'invite/:token',
  },
];

export const BusinessDesktopRoutesWithSettingsLayout: RouteObject[] = [];
export const BusinessDesktopRoutesWithoutMainLayout: RouteObject[] = [];
export const BusinessResourceRoutes: RouteObject[] = [];
