import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { unzipSync } from 'fflate';

// Same upstream Windows distribution as the embedded OpenBot revision. The UIA
// companion provides the driver's Windows accessibility worker.
const version = '0.52.9';
const files = {
  'cua-driver.exe': 'e21d21d25205d7c188fea6776185abb1cbd437410df6243c512d1523b0c8cbfa',
  'cua-driver-uia.exe': '9d972c01d8b965c9a083fa8b440ffd4531a76d6c78b8b3815b3e1c2aafd8f60b',
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
export async function preparePanabotComputer(root) {
  const dest = path.join(root, 'build', 'panabot-computer');
  await mkdir(dest, { recursive: true });
  const cached = await Promise.all(
    Object.entries(files).map(
      async ([name, digest]) =>
        hash(await readFile(path.join(dest, name)).catch(() => Buffer.alloc(0))) === digest,
    ),
  );
  if (cached.every(Boolean)) return;
  const url =
    'https://github.com/trycua/cua/releases/download/cua-driver-rs-v' +
    version +
    '/cua-driver-rs-' +
    version +
    '-windows-x86_64-binary.zip';
  const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!response.ok)
    throw new Error('Downloading the Windows Computer Use driver failed: ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (hash(bytes) !== 'b05c6ab050100d2b532dfa948c94742d0b95bfaf13e46e6ce44c1ee4224290e3')
    throw new Error('Computer Use archive integrity mismatch');
  const zip = unzipSync(bytes, { filter: (entry) => Object.hasOwn(files, entry.name) });
  for (const [name, digest] of Object.entries(files)) {
    if (!zip[name] || hash(zip[name]) !== digest)
      throw new Error('Computer Use binary integrity mismatch: ' + name);
    await writeFile(path.join(dest, name), zip[name]);
  }
}
