import { randomUUID } from 'node:crypto';
import { lstat, opendir, realpath } from 'node:fs/promises';
import nativePath from 'node:path';

import type { PanabotFolder } from '~common/panabot/device';

import { type FileIdentity, maximumBytes, textExtensions } from '../files';

interface FileEntry {
  identity: FileIdentity;
  name: string;
}
export class SelectedFolder {
  private constructor(
    readonly publicFolder: PanabotFolder,
    private readonly directory: string,
    private readonly folderIdentity: FileIdentity,
    private readonly files: Map<string, FileEntry>,
  ) {}

  static async open(path: string) {
    if (/^(?:\\\\|\/\/)/u.test(path)) throw new Error('PANABOT_FOLDER_UNAVAILABLE');
    const selected = await lstat(path);
    if (!selected.isDirectory() || selected.isSymbolicLink())
      throw new Error('PANABOT_FOLDER_UNAVAILABLE');
    const directory = await realpath(path);
    const folderIdentity = await lstat(directory);
    if (selected.dev !== folderIdentity.dev || selected.ino !== folderIdentity.ino)
      throw new Error('PANABOT_FOLDER_CHANGED');
    const files = new Map<string, FileEntry>();
    const publicFolder: PanabotFolder = {
      files: [],
      id: randomUUID(),
      name: nativePath.basename(directory) || directory,
      truncated: false,
    };
    let inspected = 0;
    for await (const entry of await opendir(directory)) {
      if (++inspected > 1000 || files.size === 150) {
        publicFolder.truncated = true;
        break;
      }
      if (
        !entry.isFile() ||
        entry.isSymbolicLink() ||
        entry.name.startsWith('.') ||
        !textExtensions.includes(nativePath.extname(entry.name).toLowerCase().slice(1))
      )
        continue;
      const stat = await lstat(nativePath.join(directory, entry.name)).catch(() => null);
      if (!stat?.isFile() || stat.isSymbolicLink() || stat.size > maximumBytes) continue;
      const id = randomUUID();
      files.set(id, {
        identity: { dev: stat.dev, ino: stat.ino, mtimeMs: stat.mtimeMs, size: stat.size },
        name: entry.name,
      });
      publicFolder.files.push({ id, name: entry.name, size: stat.size });
    }
    publicFolder.files.sort((a, b) => a.name.localeCompare(b.name));
    return new SelectedFolder(publicFolder, directory, folderIdentity, files);
  }

  async resolve(folderId: string, fileId: string) {
    const file = this.files.get(fileId);
    if (folderId !== this.publicFolder.id || !file) throw new Error('PANABOT_FILE_HANDLE');
    const current = await lstat(this.directory);
    if (
      !current.isDirectory() ||
      current.dev !== this.folderIdentity.dev ||
      current.ino !== this.folderIdentity.ino
    )
      throw new Error('PANABOT_FOLDER_CHANGED');
    const path = nativePath.join(this.directory, file.name);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('PANABOT_FILE_CHANGED');
    return { identity: file.identity, path };
  }
}
