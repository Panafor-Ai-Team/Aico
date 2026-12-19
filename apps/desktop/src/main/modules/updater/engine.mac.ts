import { existsSync } from 'node:fs';
import path from 'node:path';

import type { UpdateChannel } from '@lobechat/electron-client-ipc';
import { app } from 'electron';

import { getSparkleFeedUrl, UPDATE_SERVER_URL } from './configs';
import type { UpdateEngine } from './engine';
import { SparkleEngine } from './sparkleEngine';
import { UnsignedMacDmgEngine } from './unsignedMacDmgEngine';

/**
 * Signed macOS builds bundle `sparkle/sparkle_bridge.node` via electron-builder
 * when `SPARKLE_ED_PUBLIC_KEY` is configured. Unsigned packaged macOS builds
 * intentionally omit Sparkle and instead download/verify the `.dmg` directly.
 */
const isUnsignedPackagedMac = () =>
  Boolean(
    app.isPackaged &&
    process.resourcesPath &&
    !existsSync(path.join(process.resourcesPath, 'sparkle/sparkle_bridge.node')),
  );

export const createUpdateEngine = async (channel: UpdateChannel): Promise<UpdateEngine> => {
  if (!UPDATE_SERVER_URL || isUnsignedPackagedMac()) {
    return new UnsignedMacDmgEngine();
  }

  return SparkleEngine.create({
    appcastUrl: getSparkleFeedUrl(UPDATE_SERVER_URL, channel),
    currentVersion: app.getVersion(),
  });
};
