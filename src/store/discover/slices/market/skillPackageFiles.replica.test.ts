/**
 * @vitest-environment happy-dom
 *
 * An uninstalled Market skill's package files are a replica persisted to
 * IndexedDB, so a reopened Skill Store detail paints its file tree without
 * waiting for the zip download again; an installed skill never downloads it.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { marketApiService } from '@/services/marketApi';
import { useDiscoverStore } from '@/store/discover';
import {
  pending,
  replicaWrapper as wrapper,
  useReplicaHarness,
} from '@/store/discover/__tests__/replicaHarness';
import { marketSelectors } from '@/store/discover/selectors';

const localUrl = '/market/skills/pdf-tools/download';

const usePackageFiles = (downloadUrl?: string) => {
  const { queryKey } = useDiscoverStore((s) => s.useSkillPackageFiles)(downloadUrl);
  return useDiscoverStore(marketSelectors.skillPackageFiles(queryKey));
};

describe('skill package files replica', () => {
  const { persist } = useReplicaHarness('skill-files');

  it('paints the persisted files before the download finishes', async () => {
    await persist('discoverSkillPackageFiles', localUrl, [
      { content: 'print("hi")', path: 'scripts/run.py' },
    ]);
    vi.spyOn(marketApiService, 'getSkillPackageFiles').mockImplementation(pending);

    const { result } = renderHook(() => usePackageFiles(localUrl), { wrapper });

    await waitFor(() => expect(result.current?.[0]?.path).toBe('scripts/run.py'));
  });

  it('previews the exact remote archive and keeps its files separate from the local snapshot', async () => {
    const remoteUrl = 'https://market.example/skills/pdf-tools/download?version=1.2.0';
    const zip = zipSync({ 'pdf-tools/scripts/run.py': strToU8('remote') });
    const download = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Uint8Array(zip)));
    const { result, rerender } = renderHook((url: string) => usePackageFiles(url), {
      initialProps: remoteUrl,
      wrapper,
    });

    await waitFor(() => expect(result.current?.[0]?.content).toBe('remote'));
    expect(download).toHaveBeenCalledWith(remoteUrl);
    const localZip = zipSync({ 'pdf-tools/scripts/run.py': strToU8('local') });
    download.mockResolvedValue(new Response(new Uint8Array(localZip)));
    rerender(localUrl);
    await waitFor(() => expect(result.current?.[0]?.content).toBe('local'));
    expect(download).toHaveBeenCalledWith(localUrl);
  });

  it('does not download a package when already installed or waiting for details', async () => {
    const download = vi.spyOn(marketApiService, 'getSkillPackageFiles');

    const { result } = renderHook(() => usePackageFiles(), { wrapper });

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current).toBeUndefined();
    expect(download).not.toHaveBeenCalled();
  });
});
