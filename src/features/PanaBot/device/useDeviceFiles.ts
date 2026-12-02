import { useEffect, useRef, useState } from 'react';

import { ensureElectronIpc } from '@/utils/electron/ipc';

import type {
  PanabotDeviceBridge,
  PanabotFolder,
} from '../../../../apps/desktop/src/common/panabot/device';
import type { PanabotScope } from '../bridge';

const device = (): PanabotDeviceBridge => ensureElectronIpc().panabotDevice;
type Failure = 'device.error' | 'device.screenError' | 'device.fileChanged';
type Message = { key: 'device.imported' | 'device.saved'; name: string };

export function useDeviceFiles(scope: PanabotScope, refresh: () => Promise<void>) {
  const [folder, setFolder] = useState<PanabotFolder | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const [message, setMessage] = useState<Message>();
  const generation = useRef(0);
  const pending = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const request = ++generation.current;
    setFolder(null);
    setFailure(undefined);
    setMessage(undefined);
    setBusy(false);
    pending.current = false;
    void device()
      .folder({ scope })
      .then((value) => {
        if (generation.current === request) setFolder(value);
      })
      .catch(() => {
        if (generation.current === request) setFailure('device.error');
      });
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, [scope]);

  async function run(work: (current: () => boolean) => Promise<void>) {
    if (pending.current || !mounted.current) return;
    const request = ++generation.current;
    const current = () => generation.current === request;
    pending.current = true;
    setBusy(true);
    setFailure(undefined);
    setMessage(undefined);
    try {
      await work(current);
    } catch (error) {
      if (!current()) return;
      const reason = error instanceof Error ? error.message : '';
      setFailure(
        reason.includes('PANABOT_SCREEN_')
          ? 'device.screenError'
          : /PANABOT_(?:FILE|FOLDER)_/u.test(reason)
            ? 'device.fileChanged'
            : 'device.error',
      );
    } finally {
      if (current()) {
        pending.current = false;
        setBusy(false);
      }
    }
  }

  return {
    busy,
    failure,
    folder,
    message,
    choose: () =>
      run(async (current) => {
        const chosen = await device().chooseFolder({ scope });
        if (current() && chosen) setFolder(chosen);
      }),
    attach: (fileId: string) =>
      run(async (current) => {
        if (!folder) return;
        const file = await device().attachFromFolder({ fileId, folderId: folder.id, scope });
        if (!current()) return;
        await refresh();
        if (current()) setMessage({ key: 'device.imported', name: file.name });
      }),
    exportReport: (id: string) =>
      run(async (current) => {
        const name = await device().exportReport({ id, scope });
        if (current() && name) setMessage({ key: 'device.saved', name });
      }),
    capture: () =>
      run(async (current) => {
        const name = await device().saveScreenshot({ scope });
        if (current() && name) setMessage({ key: 'device.saved', name });
      }),
  };
}
