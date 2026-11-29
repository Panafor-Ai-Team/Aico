import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { PanabotFolder } from '../../../../apps/desktop/src/common/panabot/device';
import { useDeviceFiles } from './useDeviceFiles';

const device = vi.hoisted(() => ({
  attachFromFolder: vi.fn(),
  chooseFolder: vi.fn(),
  folder: vi.fn(),
  saveScreenshot: vi.fn(),
}));
vi.mock('@/utils/electron/ipc', () => ({ ensureElectronIpc: () => ({ panabotDevice: device }) }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const scope = { organizationId: 'org', ownerKey: 'viewer' };
const picked: PanabotFolder = {
  files: [{ id: 'file', name: 'notes.txt', size: 4 }],
  id: 'folder',
  name: 'Work',
  truncated: false,
};

it('preserves the latest folder choice and attaches only its scoped file handle', async () => {
  let finish!: (value: PanabotFolder | null) => void;
  device.folder.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  device.chooseFolder.mockResolvedValue(picked);
  device.attachFromFolder.mockResolvedValue({ name: 'notes.txt' });
  const refresh = vi.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useDeviceFiles(scope, refresh));
  await act(() => result.current.choose());
  await act(async () => finish(null));
  expect(result.current.folder).toEqual(picked);
  await act(() => result.current.attach('file'));
  expect(device.attachFromFolder).toHaveBeenCalledExactlyOnceWith({
    fileId: 'file',
    folderId: 'folder',
    scope,
  });
  expect(result.current.message).toEqual({ key: 'device.imported', name: 'notes.txt' });
  expect(refresh).toHaveBeenCalledOnce();
  expect(device.saveScreenshot).not.toHaveBeenCalled();
});

it('discards a picker result if the user switched workspace while the dialog was open', async () => {
  device.folder.mockResolvedValue(null);
  let finish!: (value: PanabotFolder | null) => void;
  device.chooseFolder.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const refresh = vi.fn();
  const { result, rerender } = renderHook(({ current }) => useDeviceFiles(current, refresh), {
    initialProps: { current: scope },
  });
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.choose();
  });
  rerender({ current: { ...scope, organizationId: 'other' } });
  await act(async () => {
    finish(picked);
    await pending;
  });
  expect(result.current.folder).toBeNull();
  expect(result.current.busy).toBe(false);
});
