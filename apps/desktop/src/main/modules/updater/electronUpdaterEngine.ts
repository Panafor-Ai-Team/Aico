import log from 'electron-log';
import { autoUpdater } from 'electron-updater';

import { isDev } from '@/const/env';
import { getDesktopEnv } from '@/env';
import type { LogLevel } from '@/utils/structuredLog';
import { writeStructuredLog } from '@/utils/structuredLog';

import { GITHUB_UPDATE_REPO, UPDATE_SERVER_URL, updaterConfig } from './configs';
import type { UpdateEngine } from './engine';

autoUpdater.autoInstallOnAppQuit = false;

/**
 * electron-updater's own lines keep going to `main.log` (the update-test docs
 * grep it) and also reach `main.jsonl` with the rest of the main process.
 */
const toUpdaterLogger = (level: LogLevel) => (message?: unknown) => {
  log[level](message);
  writeStructuredLog({ level, message, ns: 'electron-updater', process: 'main' });
};
const updaterLogger = {
  debug: toUpdaterLogger('debug'),
  error: toUpdaterLogger('error'),
  info: toUpdaterLogger('info'),
  warn: toUpdaterLogger('warn'),
};

export const electronUpdaterEngine: UpdateEngine = {
  checkForUpdates: () => autoUpdater.checkForUpdates(),
  configure: (channel) => {
    log.transports.file.level = 'info';
    autoUpdater.logger = updaterLogger;
    // QA U04: honor the configured background download — when the installed
    // build is behind the published release, the update downloads silently
    // and the installer's restart prompt opens immediately on Update.
    autoUpdater.autoDownload = updaterConfig.app.autoDownloadUpdate;
    autoUpdater.forceDevUpdateConfig = isDev || getDesktopEnv().FORCE_DEV_UPDATE_CONFIG;
    autoUpdater.allowPrerelease = channel !== 'stable';
    if (!autoUpdater.forceDevUpdateConfig) {
      const baseUrl = UPDATE_SERVER_URL?.replace(/\/(stable|nightly|canary|beta)\/?$/, '').replace(
        /\/$/,
        '',
      );
      autoUpdater.channel = channel;
      autoUpdater.setFeedURL(
        baseUrl
          ? { provider: 'generic', url: `${baseUrl}/${channel}` }
          : { ...GITHUB_UPDATE_REPO, provider: 'github' },
      );
    }
    // The channel setter mutates this flag. Windows/Linux retain rollback support.
    autoUpdater.allowDowngrade = true;
  },
  downloadUpdate: () => autoUpdater.downloadUpdate(),
  installOnQuit: () => {
    autoUpdater.autoInstallOnAppQuit = true;
  },
  isActive: () => autoUpdater.isUpdaterActive(),
  kind: 'electron-updater',
  on: (event, listener) => {
    autoUpdater.on(event, listener as (...args: any[]) => void);
  },
  // `isSilent = false` launches the interactive installer wizard directly on
  // Windows (NSIS `oneClick: false`); `isForceRunAfter = true` relaunches the
  // app once installation completes. Linux package/AppImage updaters ignore `isSilent`.
  quitAndInstall: () => autoUpdater.quitAndInstall(false, true),
};
