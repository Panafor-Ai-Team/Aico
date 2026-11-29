import { ensureElectronIpc } from '@/utils/electron/ipc';

import type { PanabotBrowserBridge } from '../../../../apps/desktop/src/common/panabot/browser';

export type * from '../../../../apps/desktop/src/common/panabot/browser';
export const getBrowserBridge = (): PanabotBrowserBridge => ensureElectronIpc().panabotBrowser;
