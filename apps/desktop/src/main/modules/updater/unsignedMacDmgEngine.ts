import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

import type { UpdateChannel } from '@lobechat/electron-client-ipc';
import { app as electronApp, net, shell } from 'electron';
import semver from 'semver';

import { createLogger } from '@/utils/logger';

import { GITHUB_UPDATE_REPO, UPDATE_SERVER_URL } from './configs';
import type { UpdateEngine, UpdateEngineEvents } from './engine';

const logger = createLogger('modules:updater:UnsignedMacDmgEngine');

const MANIFEST_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;
const PROGRESS_EMIT_INTERVAL_MS = 250;

export interface MacManifestFile {
  sha512: string;
  size: number;
  url: string;
}

export interface ParsedMacManifest {
  files: MacManifestFile[];
  releaseDate: string;
  releaseNotes?: string;
  version: string;
}

const stripYamlQuotes = (raw: string): string => {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

/**
 * Parse electron-builder's `stable-mac.yml` / `latest-mac.yml` without adding a
 * runtime YAML dependency to the Electron main bundle.
 */
export const parseMacUpdateManifest = (yamlText: string): ParsedMacManifest | null => {
  const lines = yamlText.split(/\r?\n/);
  let version = '';
  let releaseDate = '';
  let releaseNotes: string | undefined;
  const files: MacManifestFile[] = [];

  let inFiles = false;
  let currentFile: Partial<MacManifestFile> | null = null;
  const flushFile = () => {
    if (currentFile?.url && currentFile.sha512) {
      files.push({
        sha512: currentFile.sha512,
        size: currentFile.size ?? 0,
        url: currentFile.url,
      });
    }
    currentFile = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;

    // Top-level key (no leading whitespace)
    if (!/^\s/.test(line)) {
      if (inFiles) {
        flushFile();
        inFiles = false;
      }

      const topMatch = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
      if (!topMatch) continue;
      const [, key, rawVal] = topMatch;

      if (key === 'files') {
        inFiles = true;
      } else if (key === 'version') {
        version = stripYamlQuotes(rawVal);
      } else if (key === 'releaseDate') {
        releaseDate = stripYamlQuotes(rawVal);
      } else if (key === 'releaseNotes') {
        const val = rawVal.trim();
        if (val === '|' || val === '>-' || val === '|-' || val === '>') {
          const block: string[] = [];
          while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || !lines[i + 1].trim())) {
            i++;
            block.push(lines[i].replace(/^ {2}/, ''));
          }
          releaseNotes = block.join('\n').trim();
        } else if (val) {
          releaseNotes = stripYamlQuotes(val);
        }
      }
      continue;
    }

    if (!inFiles) continue;

    const itemMatch = /^\s*-\s+([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (itemMatch) {
      flushFile();
      currentFile = {};
      const [, key, rawVal] = itemMatch;
      if (key === 'url') currentFile.url = stripYamlQuotes(rawVal);
      if (key === 'sha512') currentFile.sha512 = stripYamlQuotes(rawVal);
      if (key === 'size') currentFile.size = Number(rawVal.trim()) || 0;
      continue;
    }

    const fieldMatch = /^\s+([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (fieldMatch && currentFile) {
      const [, key, rawVal] = fieldMatch;
      if (key === 'url') currentFile.url = stripYamlQuotes(rawVal);
      if (key === 'sha512') currentFile.sha512 = stripYamlQuotes(rawVal);
      if (key === 'size') currentFile.size = Number(rawVal.trim()) || 0;
    }
  }

  if (inFiles) flushFile();
  if (!version || files.length === 0) return null;

  return { files, releaseDate: releaseDate || new Date().toISOString(), releaseNotes, version };
};

export const selectMacDmgAsset = (
  files: MacManifestFile[],
  arch: string,
): MacManifestFile | undefined => {
  const dmgs = files.filter((file) => file.url.toLowerCase().endsWith('.dmg'));
  if (dmgs.length === 0) return undefined;

  if (arch === 'arm64') {
    return dmgs.find((file) => file.url.includes('-arm64.dmg'));
  }

  return (
    dmgs.find((file) => file.url.includes('-x64.dmg')) ??
    dmgs.find((file) => !file.url.includes('-arm64.dmg'))
  );
};

const stripChannelSuffix = (url: string) =>
  url.replace(/\/(stable|nightly|canary|beta)\/?$/, '').replace(/\/$/, '');

const hashFileSha512Base64 = async (filePath: string): Promise<string> => {
  const { createReadStream } = await import('node:fs');
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('base64')));
  });
};

type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;

export interface UnsignedMacDmgEngineOptions {
  arch?: string;
  cacheDir?: string;
  currentVersion?: string;
  fetchImpl?: FetchImpl;
  openPath?: (targetPath: string) => Promise<string>;
  quitApp?: () => void;
  registerWillQuit?: (handler: () => void) => void;
  updateServerUrl?: string;
}

interface PendingRelease {
  asset: MacManifestFile;
  downloadUrl: string;
  fileName: string;
  releaseDate: string;
  releaseNotes?: string;
  version: string;
}

/**
 * Self-hosted update engine for unsigned macOS builds (where Sparkle / Squirrel.Mac
 * reject unsigned code signatures). Checks `{server}/{channel}/{channel}-mac.yml`,
 * silently downloads & SHA-512-verifies the matching `.dmg`, and opens the `.dmg`
 * installation window directly when the user clicks Update.
 */
export class UnsignedMacDmgEngine implements UpdateEngine {
  public readonly kind = 'mac-dmg' as const;

  private readonly emitter = new EventEmitter();
  private readonly arch: string;
  private readonly cacheDir: string;
  private readonly currentVersion: string;
  private readonly fetchImpl: FetchImpl;
  private readonly openPath: (targetPath: string) => Promise<string>;
  private readonly quitApp: () => void;
  private readonly registerWillQuit: (handler: () => void) => void;
  private readonly updateServerUrl?: string;

  private channel: UpdateChannel = 'stable';
  private pending: PendingRelease | null = null;
  private downloadedPath: string | null = null;
  private openOnQuitRegistered = false;
  private openingNow = false;

  constructor(options: UnsignedMacDmgEngineOptions = {}) {
    this.arch = options.arch ?? process.arch;
    this.cacheDir =
      options.cacheDir ?? path.join(electronApp.getPath('userData'), 'pending-updates');
    this.currentVersion = options.currentVersion ?? electronApp.getVersion();
    this.fetchImpl = options.fetchImpl ?? ((url, init) => net.fetch(url, init));
    this.openPath = options.openPath ?? ((targetPath) => shell.openPath(targetPath));
    this.quitApp = options.quitApp ?? (() => electronApp.quit());
    this.registerWillQuit =
      options.registerWillQuit ?? ((handler) => electronApp.once('will-quit', handler));
    this.updateServerUrl = options.updateServerUrl ?? UPDATE_SERVER_URL;
  }

  public isActive = () => true;

  public configure = (channel: UpdateChannel) => {
    this.channel = channel;
  };

  public on = <K extends keyof UpdateEngineEvents>(
    event: K,
    listener: (...args: UpdateEngineEvents[K]) => void,
  ) => {
    this.emitter.on(event, listener as (...args: unknown[]) => void);
  };

  private emit<K extends keyof UpdateEngineEvents>(event: K, ...args: UpdateEngineEvents[K]) {
    this.emitter.emit(event, ...args);
  }

  private getFeedBaseUrl(): string {
    if (this.updateServerUrl) {
      return `${stripChannelSuffix(this.updateServerUrl)}/${this.channel}`;
    }
    return `https://github.com/${GITHUB_UPDATE_REPO.owner}/${GITHUB_UPDATE_REPO.repo}/releases/latest/download`;
  }

  private async fetchManifest(): Promise<{ feedBase: string; manifest: ParsedMacManifest }> {
    const feedBase = this.getFeedBaseUrl();
    const candidates =
      this.channel === 'stable'
        ? [`${feedBase}/stable-mac.yml`, `${feedBase}/latest-mac.yml`]
        : [`${feedBase}/${this.channel}-mac.yml`];

    let lastStatus = 0;
    let lastUrl = candidates[0];

    for (const url of candidates) {
      lastUrl = url;
      const res = await this.fetchImpl(url, {
        headers: { 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS),
      });
      if (res.ok) {
        const parsed = parseMacUpdateManifest(await res.text());
        if (!parsed) throw new Error(`Invalid macOS update manifest at ${url}`);
        return { feedBase, manifest: parsed };
      }
      lastStatus = res.status;
      if (res.status !== 404) break;
    }

    throw new Error(`Cannot find ${path.posix.basename(lastUrl)} (HTTP ${lastStatus})`);
  }

  public checkForUpdates = async () => {
    this.emit('checking-for-update');

    try {
      const { feedBase, manifest } = await this.fetchManifest();
      const asset = selectMacDmgAsset(manifest.files, this.arch);
      if (!asset) {
        throw new Error(
          `No macOS .dmg installer found for arch=${this.arch} in v${manifest.version}`,
        );
      }

      const currentValid = semver.valid(this.currentVersion);
      const latestValid = semver.valid(manifest.version);
      const isNewer = Boolean(currentValid && latestValid && semver.gt(latestValid, currentValid));

      if (!isNewer) {
        this.pending = null;
        this.emit('update-not-available', {
          releaseDate: manifest.releaseDate,
          version: this.currentVersion,
        });
        return;
      }

      const fileName = path.posix.basename(asset.url);
      if (!fileName || fileName.includes('..') || !fileName.endsWith('.dmg')) {
        throw new Error(`Unsafe macOS installer filename: ${asset.url}`);
      }

      const downloadUrl = /^https?:\/\//i.test(asset.url)
        ? asset.url
        : `${feedBase}/${asset.url.replace(/^\/+/, '')}`;

      this.pending = {
        asset,
        downloadUrl,
        fileName,
        releaseDate: manifest.releaseDate,
        releaseNotes: manifest.releaseNotes,
        version: manifest.version,
      };

      this.emit('update-available', {
        releaseDate: manifest.releaseDate,
        releaseNotes: manifest.releaseNotes,
        version: manifest.version,
      });
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.emit('error', err);
      throw err;
    }
  };

  private async cleanupOlderDmgs(keepFileName: string) {
    try {
      const entries = await readdir(this.cacheDir);
      await Promise.all(
        entries
          .filter(
            (name) => name !== keepFileName && (name.endsWith('.dmg') || name.endsWith('.part')),
          )
          .map((name) => rm(path.join(this.cacheDir, name), { force: true })),
      );
    } catch {
      // Best-effort cache cleanup
    }
  }

  public downloadUpdate = async () => {
    if (!this.pending) return;

    const release = this.pending;
    await mkdir(this.cacheDir, { recursive: true });
    const destPath = path.join(this.cacheDir, release.fileName);

    // Reuse an already-downloaded installer when its SHA-512 matches the manifest.
    try {
      const existing = await stat(destPath);
      if (existing.isFile()) {
        const existingHash = await hashFileSha512Base64(destPath);
        if (existingHash === release.asset.sha512) {
          logger.info(`Reusing verified cached installer: ${destPath}`);
          this.downloadedPath = destPath;
          this.emit('update-downloaded', {
            releaseDate: release.releaseDate,
            releaseNotes: release.releaseNotes,
            version: release.version,
          });
          return;
        }
      }
    } catch {
      // File does not exist yet
    }

    const partPath = `${destPath}.${process.pid}.part`;

    try {
      const response = await this.fetchImpl(release.downloadUrl, {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (!response.ok || !response.body) {
        throw new Error(`Failed to download ${release.fileName} (HTTP ${response.status})`);
      }

      const total = Number(response.headers.get('content-length')) || release.asset.size || 0;
      const hash = createHash('sha512');
      const writer = createWriteStream(partPath);
      const startedAt = Date.now();
      let transferred = 0;
      let lastEmitAt = 0;

      const bodyStream = Readable.fromWeb(response.body as WebReadableStream);

      await new Promise<void>((resolve, reject) => {
        const fail = (err: unknown) => {
          bodyStream.destroy();
          writer.destroy();
          reject(err);
        };
        bodyStream.on('data', (chunk: Buffer) => {
          hash.update(chunk);
          transferred += chunk.length;
          const now = Date.now();
          if (
            now - lastEmitAt >= PROGRESS_EMIT_INTERVAL_MS ||
            (total > 0 && transferred >= total)
          ) {
            lastEmitAt = now;
            const elapsedSec = Math.max(0.001, (now - startedAt) / 1000);
            this.emit('download-progress', {
              bytesPerSecond: Math.round(transferred / elapsedSec),
              percent: total > 0 ? Math.min(100, (transferred / total) * 100) : 0,
              total,
              transferred,
            });
          }
          if (!writer.write(chunk)) {
            bodyStream.pause();
            writer.once('drain', () => bodyStream.resume());
          }
        });
        bodyStream.on('error', fail);
        writer.on('error', fail);
        bodyStream.on('end', () => writer.end());
        writer.on('finish', resolve);
      });

      const actualSha512 = hash.digest('base64');
      if (actualSha512 !== release.asset.sha512) {
        throw new Error(`SHA-512 mismatch for ${release.fileName}`);
      }

      await rename(partPath, destPath);
      await this.cleanupOlderDmgs(release.fileName);

      this.downloadedPath = destPath;
      this.emit('update-downloaded', {
        releaseDate: release.releaseDate,
        releaseNotes: release.releaseNotes,
        version: release.version,
      });
    } catch (error) {
      await rm(partPath, { force: true }).catch(() => {});
      const err = error instanceof Error ? error : new Error(String(error));
      this.emit('error', err);
      throw err;
    }
  };

  public installOnQuit = () => {
    if (this.openOnQuitRegistered || !this.downloadedPath) return;
    this.openOnQuitRegistered = true;
    this.registerWillQuit(() => {
      if (this.openingNow || !this.downloadedPath) return;
      void this.openPath(this.downloadedPath);
    });
  };

  public quitAndInstall = () => {
    const targetPath = this.downloadedPath;
    if (!targetPath) {
      logger.warn('quitAndInstall called before a .dmg was downloaded');
      this.quitApp();
      return;
    }

    this.openingNow = true;
    logger.info(`Opening downloaded macOS installer: ${targetPath}`);
    void this.openPath(targetPath)
      .then((errMsg) => {
        if (errMsg) logger.error(`Failed to open downloaded .dmg: ${errMsg}`);
      })
      .catch((error) => {
        logger.error('Failed to open downloaded .dmg:', error);
      })
      .finally(() => {
        this.quitApp();
      });
  };
}
