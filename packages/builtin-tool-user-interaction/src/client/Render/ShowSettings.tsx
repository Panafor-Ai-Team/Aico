'use client';

import type { BuiltinRenderProps } from '@lobechat/types';
import { Spin } from '@lobehub/ui';
import { lazy, Suspense } from 'react';

import type { ShowSettingsArgs, WorkspaceActionArgs } from '../../types';
import { usePrivateChat } from './usePrivateChat';

const WorkspaceAction = lazy(() => import('./WorkspaceAction'));
const Appearance = lazy(() => import('@/features/Settings/common/features/Common/Common'));
const Display = lazy(() => import('@/features/Settings/conversation/features/Display'));
const Reply = lazy(() => import('@/features/Settings/conversation/features/Reply'));
const Sending = lazy(() => import('@/features/Settings/conversation/features/Sending'));
const SettingsMatches = lazy(() => import('./SettingsMatches'));

// Mount the same forms as Settings. Model arguments never become props, paths or preference values.
function renderPanel(state: ShowSettingsArgs) {
  switch (state.panel) {
    case 'replyCost': {
      return <Display usageOnly />;
    }
    case 'messageDisplay': {
      return <Display />;
    }
    case 'appearance': {
      return <Appearance />;
    }
    case 'reply': {
      return <Reply />;
    }
    case 'sending': {
      return <Sending />;
    }
    case 'search': {
      return typeof state.query === 'string' && state.query.trim() && state.query.length <= 80 ? (
        <SettingsMatches query={state.query} />
      ) : null;
    }
    default: {
      return null;
    }
  }
}

export function WorkspaceActionRender({
  pluginState,
  pluginError,
}: BuiltinRenderProps<WorkspaceActionArgs, WorkspaceActionArgs>) {
  const privateChat = usePrivateChat();
  if (!privateChat || pluginError || !pluginState) return null;
  return (
    <Suspense fallback={<Spin size="small" />}>
      <WorkspaceAction area={pluginState.area} />
    </Suspense>
  );
}

export default function ShowSettingsRender({
  pluginError,
  pluginState,
}: BuiltinRenderProps<ShowSettingsArgs, ShowSettingsArgs>) {
  const privateChat = usePrivateChat();
  if (!privateChat || pluginError || !pluginState) return null;

  return <Suspense fallback={<Spin size="small" />}>{renderPanel(pluginState)}</Suspense>;
}
