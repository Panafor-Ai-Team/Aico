import { ensureElectronIpc } from '@/utils/electron/ipc';

import type {
  PanabotBridge,
  PanabotCommand,
} from '../../../apps/desktop/src/common/panabot/contracts';

export type * from '../../../apps/desktop/src/common/panabot/contracts';

type WithoutId<T> = T extends unknown ? Omit<T, 'commandId'> : never;
export type CommandInput = WithoutId<PanabotCommand>;

export const getPanabotBridge = (): PanabotBridge => ensureElectronIpc().panabot;
