import type { DeviceListItem } from '@lobechat/types';
import { isManagedCloudDevice } from '@lobechat/types';

/** PanaChat offers connected devices only. Stored bindings stay intact. */
export const CLOUD_EXECUTION_ENABLED = false;

export const isAvailableExecutionDevice = (device: DeviceListItem) =>
  CLOUD_EXECUTION_ENABLED || !isManagedCloudDevice(device);
