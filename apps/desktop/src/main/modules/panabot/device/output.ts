import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, lstat, open, realpath, rename, unlink } from 'node:fs/promises';
import nativePath from 'node:path';

import { textExtensions } from '../files';

async function existing(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function saveNativeOutput(
  selectedPath: string,
  extension: string,
  bytes: Buffer,
  check: () => void,
  { overwrite = true }: { overwrite?: boolean } = {},
) {
  if (
    !(extension === '.png' || textExtensions.some((type) => extension === '.' + type)) ||
    nativePath.extname(selectedPath).toLowerCase() !== extension ||
    /^(?:\\\\|\/\/)/u.test(selectedPath)
  )
    throw new Error('PANABOT_OUTPUT_TYPE');
  const directory = await realpath(nativePath.dirname(selectedPath));
  const name = nativePath.basename(selectedPath);
  const path = nativePath.join(directory, name);
  const before = await existing(path);
  if (before && !overwrite) throw new Error('PANABOT_OUTPUT_EXISTS');
  if (before && !before.isFile()) throw new Error('PANABOT_OUTPUT_TYPE');
  const temp = nativePath.join(directory, '.panabot-' + randomUUID() + '.tmp');
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const current = await existing(path);
    if (current && !overwrite) throw new Error('PANABOT_OUTPUT_EXISTS');
    if (
      current?.dev !== before?.dev ||
      current?.ino !== before?.ino ||
      current?.mtimeMs !== before?.mtimeMs
    )
      throw new Error('PANABOT_OUTPUT_CHANGED');
    check();
    // Publishing a new file never overwrites a concurrently created destination.
    if (before) await rename(temp, path);
    else {
      try {
        await link(temp, path);
      } catch (error) {
        if (
          !['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS'].includes(
            (error as NodeJS.ErrnoException).code ?? '',
          )
        )
          throw error;
        check();
        await copyFile(temp, path, constants.COPYFILE_EXCL);
      }
    }
    return name;
  } finally {
    await unlink(temp).catch(() => {});
  }
}
