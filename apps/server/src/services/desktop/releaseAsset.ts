import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

const DEFAULT_DIR = '/app/desktop-releases';

const ALLOWED_CHANNELS = new Set(['canary', 'stable']);

/**
 * Release filenames produced by electron-builder / mergeMacReleaseFiles:
 * e.g. `stable.yml`, `latest-linux.yml`, `Panachat-1.0.12-setup.exe`,
 * `Panachat-1.0.12-arm64.dmg`, `panachat-desktop_1.0.12_amd64.deb`, `*.blockmap`.
 * Rejects path separators, leading dots, spaces, and arbitrary extensions.
 */
const SAFE_FILENAME =
  /^[A-Za-z0-9][\w.-]*\.(?:AppImage|blockmap|deb|dmg|exe|rpm|snap|tar\.gz|xml|ya?ml|zip)$/;

const MANIFEST_FILENAME = /\.(?:xml|ya?ml)$/;

const CONTENT_TYPES: Array<[RegExp, string]> = [
  [/\.ya?ml$/, 'text/yaml; charset=utf-8'],
  [/\.xml$/, 'application/xml; charset=utf-8'],
  [/\.zip$/, 'application/zip'],
  [/\.tar\.gz$/, 'application/gzip'],
  [/\.deb$/, 'application/vnd.debian.binary-package'],
  [/\.rpm$/, 'application/x-rpm'],
];

const getContentType = (filename: string): string => {
  for (const [pattern, type] of CONTENT_TYPES) {
    if (pattern.test(filename)) return type;
  }
  return 'application/octet-stream';
};

export interface ByteRange {
  end: number;
  start: number;
}

/**
 * Parse a single HTTP `Range: bytes=start-end` header per RFC 9110.
 * Returns `null` when absent/unsupported (caller serves full file),
 * `'unsatisfiable'` for malformed or out-of-bounds byte ranges (caller returns 416).
 */
export const parseByteRange = (
  rangeHeader: string | null,
  fileSize: number,
): ByteRange | 'unsatisfiable' | null => {
  if (!rangeHeader) return null;
  if (!rangeHeader.startsWith('bytes=')) return null;

  const spec = rangeHeader.slice('bytes='.length).trim();
  // Multi-range requests are not used by electron-updater; serve the full response.
  if (spec.includes(',')) return null;

  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return 'unsatisfiable';

  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return 'unsatisfiable';
  if (fileSize <= 0) return 'unsatisfiable';

  if (!startStr) {
    const suffixLength = Number(endStr);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return 'unsatisfiable';
    const start = Math.max(0, fileSize - suffixLength);
    return { end: fileSize - 1, start };
  }

  const start = Number(startStr);
  const end = endStr ? Math.min(Number(endStr), fileSize - 1) : fileSize - 1;

  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= fileSize ||
    start > end
  ) {
    return 'unsatisfiable';
  }

  return { end, start };
};

export interface ResolvedReleaseFile {
  filePath: string;
  size: number;
}

/**
 * Resolve `{rootDir}/{channel}/{filename}` while verifying that symlinks stay
 * inside both the configured root directory and the channel's resolved target
 * directory (supports atomic `stable -> releases/<version>` symlink swaps).
 */
export const resolveDesktopReleaseFile = async (
  channel: string,
  filename: string,
  rootDir = process.env.DESKTOP_RELEASES_DIR || DEFAULT_DIR,
): Promise<ResolvedReleaseFile | undefined> => {
  if (!ALLOWED_CHANNELS.has(channel) || !SAFE_FILENAME.test(filename)) return undefined;

  try {
    const [realRoot, realChannelDir] = await Promise.all([
      realpath(rootDir),
      realpath(path.join(rootDir, channel)),
    ]);

    const rootPrefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
    if (realChannelDir !== realRoot && !realChannelDir.startsWith(rootPrefix)) {
      return undefined;
    }

    const candidate = path.join(realChannelDir, filename);
    const realFile = await realpath(candidate);
    const channelPrefix = realChannelDir.endsWith(path.sep)
      ? realChannelDir
      : `${realChannelDir}${path.sep}`;

    if (!realFile.startsWith(channelPrefix)) return undefined;

    const info = await stat(realFile);
    if (!info.isFile()) return undefined;

    return { filePath: realFile, size: info.size };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw error;
  }
};

const buildHeaders = (filename: string, length: number, extra?: Record<string, string>) => {
  const isManifest = MANIFEST_FILENAME.test(filename);
  const headers: Record<string, string> = {
    'Accept-Ranges': 'bytes',
    'Cache-Control': isManifest
      ? 'no-cache, no-store, must-revalidate'
      : 'public, max-age=31536000, immutable',
    'Content-Length': String(length),
    'Content-Type': getContentType(filename),
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  };
  if (!isManifest) {
    headers['Content-Disposition'] = `attachment; filename="${filename}"`;
  }
  return headers;
};

/**
 * Stream a desktop release manifest or installer from the host-mounted
 * `DESKTOP_RELEASES_DIR`, supporting `HEAD` and RFC 9110 byte `Range` requests
 * for `electron-updater` differential blockmaps and resumable downloads.
 */
export const getDesktopReleaseResponse = async (
  req: Request,
  channel: string,
  filename: string,
  rootDir = process.env.DESKTOP_RELEASES_DIR || DEFAULT_DIR,
): Promise<Response> => {
  const resolved = await resolveDesktopReleaseFile(channel, filename, rootDir);
  if (!resolved) {
    return Response.json({ error: 'Desktop release file not found' }, { status: 404 });
  }

  const range = parseByteRange(req.headers.get('range'), resolved.size);
  if (range === 'unsatisfiable') {
    return new Response(null, {
      headers: {
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes */${resolved.size}`,
      },
      status: 416,
    });
  }

  const isHead = req.method.toUpperCase() === 'HEAD';

  if (range) {
    const chunkSize = range.end - range.start + 1;
    const headers = buildHeaders(filename, chunkSize, {
      'Content-Range': `bytes ${range.start}-${range.end}/${resolved.size}`,
    });
    if (isHead) return new Response(null, { headers, status: 206 });

    const stream = Readable.toWeb(
      createReadStream(resolved.filePath, { end: range.end, start: range.start }),
    ) as ReadableStream;
    return new Response(stream, { headers, status: 206 });
  }

  const headers = buildHeaders(filename, resolved.size);
  if (isHead) return new Response(null, { headers, status: 200 });

  const stream = Readable.toWeb(createReadStream(resolved.filePath)) as ReadableStream;
  return new Response(stream, { headers, status: 200 });
};
