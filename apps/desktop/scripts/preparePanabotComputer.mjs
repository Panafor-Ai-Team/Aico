import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { unzipSync } from 'fflate';

// Same upstream Windows distribution as the embedded OpenBot revision. The UIA
// companion provides the driver's Windows accessibility worker.
const version = '0.52.9';
const files = {
  'cua-driver.exe': 'e21d21d25205d7c188fea6776185abb1cbd437410df6243c512d1523b0c8cbfa',
  'cua-driver-uia.exe': '9d972c01d8b965c9a083fa8b440ffd4531a76d6c78b8b3815b3e1c2aafd8f60b',
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const releaseUrl = `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${version}`;
const linux = {
  x64: {
    target: 'x86_64',
    archive: 'f20c3d3b468778d03ec25bef32a40be2b83b3ef8961cf7816295acdbcf5ff273',
    binary: 'd0f329e0304ccb54059b8bfce940694b945475730380b463da67a22fbcd34600',
  },
  arm64: {
    target: 'arm64',
    archive: 'b3c1be792b132b9af8a0b3f54e9d2e3edab74860d27c1ed539f4907d111daf0a',
    binary: '09779104ad8e5fd26bc6d6ba8e85cca1be426f46938e938e4e74fc2ed8475d35',
  },
};

async function download(asset, digest) {
  const response = await fetch(`${releaseUrl}/${asset}`, {
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok)
    throw new Error('Downloading the Computer Use driver failed: ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (hash(bytes) !== digest) throw new Error('Computer Use archive integrity mismatch');
  return bytes;
}

async function prepareLinuxComputer(root, arch) {
  const driver = linux[arch];
  if (!driver) throw new Error('Computer Use is unavailable for this Linux build architecture');
  const dest = path.join(root, 'build', 'panabot-computer', `linux-${arch}`);
  const executable = path.join(dest, 'cua-driver');
  if (hash(await readFile(executable).catch(() => Buffer.alloc(0))) === driver.binary) {
    await chmod(executable, 0o755);
    return;
  }
  const bytes = await download(
    `cua-driver-rs-${version}-linux-${driver.target}-binary.tar.gz`,
    driver.archive,
  );
  const staging = await mkdtemp(path.join(tmpdir(), 'panabot-driver-'));
  try {
    const tarball = path.join(staging, 'driver.tar.gz');
    await writeFile(tarball, bytes);
    const { stdout: binary } = await promisify(execFile)('tar', ['-xOzf', tarball, 'cua-driver'], {
      encoding: 'buffer',
      maxBuffer: 160 * 1024 * 1024,
    });
    if (hash(binary) !== driver.binary) throw new Error('Computer Use binary integrity mismatch');
    await mkdir(dest, { recursive: true });
    await writeFile(executable, binary, { mode: 0o755 });
    await chmod(executable, 0o755);
  } finally {
    await rm(staging, { force: true, recursive: true });
  }
}

export async function preparePanabotComputer(root, platform, arch) {
  if (platform === 'linux') return prepareLinuxComputer(root, arch);
  const dest = path.join(root, 'build', 'panabot-computer');
  await mkdir(dest, { recursive: true });
  const cached = await Promise.all(
    Object.entries(files).map(
      async ([name, digest]) =>
        hash(await readFile(path.join(dest, name)).catch(() => Buffer.alloc(0))) === digest,
    ),
  );
  if (cached.every(Boolean)) return;
  const bytes = await download(
    `cua-driver-rs-${version}-windows-x86_64-binary.zip`,
    'b05c6ab050100d2b532dfa948c94742d0b95bfaf13e46e6ce44c1ee4224290e3',
  );
  const zip = unzipSync(bytes, { filter: (entry) => Object.hasOwn(files, entry.name) });
  for (const [name, digest] of Object.entries(files)) {
    if (!zip[name] || hash(zip[name]) !== digest)
      throw new Error('Computer Use binary integrity mismatch: ' + name);
    await writeFile(path.join(dest, name), zip[name]);
  }
}
