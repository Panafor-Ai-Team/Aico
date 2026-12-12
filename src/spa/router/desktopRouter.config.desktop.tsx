'use client';

import { BotIcon } from 'lucide-react';
import type { RouteObject } from 'react-router';

import { PANABOT_PATH } from '@/features/PanaBot/path';
import { PanabotRouteTitle } from '@/features/PanaBot/RouteTitle';
import { dynamicElement, ErrorBoundary } from '@/utils/router';

import DesktopHomeRoute from './DesktopHomeRoute';
import {
  createMainAreaRouteFactory,
  createSharedDesktopRoutes,
  type MainAreaRouteOptions,
} from './desktopRouter.shared';

export { sharedMainAreaChildren } from './desktopRouter.shared';

const mainAreaRouteOptions: MainAreaRouteOptions = {
  // The first screen every tab paints — eager so it never suspends behind a chunk fetch.
  createHomeElement: () => <DesktopHomeRoute />,
  createWorkspaceSettingsIndexElement: () =>
    dynamicElement(
      () => import('@/routes/(main)/[workspaceSlug]/settings'),
      'Desktop > Workspace > Settings > Index',
    ),
};

const createSharedMainAreaChildren = createMainAreaRouteFactory(mainAreaRouteOptions);
const panabotRoute: RouteObject = {
  element: dynamicElement(() => import('@/routes/(desktop)/panabot'), 'Desktop > PanaBot'),
  errorElement: <ErrorBoundary />,
  handle: { meta: { DynamicMeta: PanabotRouteTitle, icon: BotIcon, titleKey: 'panabot:title' } },
  path: PANABOT_PATH,
};

export const createMainAreaChildren = (): RouteObject[] => [
  panabotRoute,
  ...createSharedMainAreaChildren(),
];

// The Electron root router contains only TabHost stubs, so tab titles and
// recently-viewed entries resolve metadata against this complete content tree.
export const mainAreaMetaRoutes: RouteObject[] = [
  { children: createMainAreaChildren(), path: '/' },
];

export const desktopRoutes: RouteObject[] = createSharedDesktopRoutes({
  // Page content is mounted by per-tab memory routers. The root owns only the
  // persistent TabHost shell and must not render a second copy of the pages.
  mainAreaChildren: [
    { element: null, index: true },
    { element: null, path: '*' },
  ],
  platformRoutes: [
    {
      element: dynamicElement(
        () => import('@/routes/(desktop)/desktop-onboarding'),
        'Desktop > Desktop Onboarding',
      ),
      errorElement: <ErrorBoundary />,
      path: '/desktop-onboarding',
    },
  ],
});
