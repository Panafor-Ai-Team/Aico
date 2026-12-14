'use client';

import { DEFAULT_PROVIDER } from '@lobechat/business-const';
import type { ReactNode } from 'react';
import { Navigate } from 'react-router';

import { getActiveWorkspaceSlug } from '@/business/client/hooks/useActiveWorkspaceSlug';
import {
  isBrandedProviderRouteSegment,
  toProviderRouteSegment,
} from '@/components/Branding/brandedProviderRoute';
import { buildWorkspaceAwarePath } from '@/features/Workspace/workspaceAwarePath';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';

type Props = {
  children?: ReactNode;
  /** Rendered when not in managed mode. */
  fallback: ReactNode;
  /** Current provider route segment (`all`, `openai`, `panachat`, …). */
  id?: string | null;
};

const ALLOWED = new Set([DEFAULT_PROVIDER, 'openrouter', 'aico', 'cheapvibecode']);

/** The branded slot, under any of its URL spellings. */
const isBrandedSlot = (id: string) => ALLOWED.has(id) || isBrandedProviderRouteSegment(id);

/**
 * When Aico managed billing is on, bounce every other provider surface
 * (including `/settings/provider/all`) to the branded generation provider.
 * Defaults to managed (fail-closed) so the catalog never flashes.
 */
const AicoManagedRedirect = ({ children, fallback, id }: Props) => {
  const { data: managedStatus } = useClientDataSWR('aico-provider-status', () =>
    lambdaClient.aicoBilling.getManagedProviderStatus.query(),
  );

  const aicoManaged = managedStatus?.managed ?? true;
  if (!aicoManaged) return <>{children ?? fallback}</>;

  const runtimeId = managedStatus?.runtimeProviderId ?? DEFAULT_PROVIDER;
  if (!id || id === 'all' || !isBrandedSlot(id)) {
    // The address bar shows the product slug; `runtimeId` is the storage id.
    const to = buildWorkspaceAwarePath(
      `/settings/provider/${toProviderRouteSegment(runtimeId)}`,
      getActiveWorkspaceSlug(),
    );
    return <Navigate replace to={to} />;
  }

  return <>{children ?? fallback}</>;
};

export default AicoManagedRedirect;
