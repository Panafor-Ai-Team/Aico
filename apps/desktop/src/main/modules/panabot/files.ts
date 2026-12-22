import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, rm, rmdir } from 'node:fs/promises';
import nodePath from 'node:path';

import { csvParseRows } from 'd3-dsv';
import { unzipSync } from 'fflate';

import { MAX_ATTACHMENT_BYTES } from '~common/panabot/attachmentLimits.json';
import type {
  PanabotArtifact,
  PanabotAttachment,
  PanabotDroppedFile,
} from '~common/panabot/contracts';

import { readId } from './validation';

export const maximumBytes = 2 * 1024 * 1024;
export const binaryLimit = MAX_ATTACHMENT_BYTES;

export interface FileIdentity {
  dev: number;
  ino: number;
  mtimeMs: number;
  size: number;
}

export const textExtensions = [
  'txt',
  'md',
  'csv',
  'tsv',
  'json',
  'log',
  'html',
  'svg',
  'xml',
  'yaml',
  'yml',
];

const binaryTypes: Record<string, string> = {
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  ogg: 'audio/ogg',
  pdf: 'application/pdf',
  png: 'image/png',
  wav: 'audio/wav',
  webm: 'video/webm',
  webp: 'image/webp',
  zip: 'application/zip',
};

export const attachmentExtensions = [...textExtensions, ...Object.keys(binaryTypes)];

export function binaryType(name: string): string | undefined {
  const ext = nodePath.extname(name).slice(1).toLowerCase();
  return Object.hasOwn(binaryTypes, ext) ? binaryTypes[ext] : undefined;
}

function verifyBinary(mime: string, bytes: Buffer) {
  const starts = (signature: string) =>
    bytes.toString('hex', 0, signature.length / 2) === signature;
  const header = bytes.toString('latin1', 0, 12);
  const valid: Record<string, boolean> = {
    'application/pdf': header.startsWith('%PDF-'),
    'application/zip': starts('504b0304') || starts('504b0506'),
    'audio/mp4': header.slice(4, 8) === 'ftyp',
    'audio/mpeg': header.startsWith('ID3') || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0),
    'audio/ogg': header.startsWith('OggS'),
    'audio/wav': header.startsWith('RIFF') && header.slice(8, 12) === 'WAVE',
    'image/gif': /^GIF8[79]a/.test(header),
    'image/jpeg': starts('ffd8ff'),
    'image/png': starts('89504e470d0a1a0a'),
    'image/webp': header.startsWith('RIFF') && header.endsWith('WEBP'),
    'video/mp4': header.slice(4, 8) === 'ftyp',
    'video/webm': starts('1a45dfa3'),
  };
  if (!valid[mime]) throw new Error('PANABOT_FILE_FORMAT');
}

export function validOutputName(name: string, allowBinary = false): boolean {
  const ext = nodePath.extname(name).toLowerCase().slice(1);
  const allowed = allowBinary ? attachmentExtensions : ['txt', 'md', 'csv', 'tsv', 'json', 'log'];
  return (
    name.length > 0 &&
    Buffer.byteLength(name) <= 200 &&
    name === name.trim() &&
    !name.startsWith('.') &&
    !/[<>:"/\\|?*\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/u.test(name) &&
    !/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/iu.test(name) &&
    allowed.includes(ext)
  );
}

export function redactSensitiveText(text: string): string {
  return text
    .replaceAll(
      /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z]+ )*PRIVATE KEY-----/g,
      '[redacted]',
    )
    .replaceAll(
      /\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|xox[baprs]-[A-Za-z0-9-]{12,})\b/g,
      '[redacted]',
    )
    .replaceAll(
      /((?:api[_-]?key|access[_-]?token|password|authorization)["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"'&,;}]{4,}/gi,
      '$1[redacted]',
    );
}

async function readBytes(path: string, limit: number, expected?: FileIdentity) {
  const handle = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await handle.stat();
    if (
      expected &&
      (stat.dev !== expected.dev ||
        stat.ino !== expected.ino ||
        stat.size !== expected.size ||
        stat.mtimeMs !== expected.mtimeMs)
    )
      throw new Error('PANABOT_FILE_CHANGED');
    if (!stat.isFile() || stat.size > limit) throw new Error('PANABOT_FILE_SIZE');
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const end = await handle.stat();
    if (offset !== stat.size || end.size !== stat.size || end.mtimeMs !== stat.mtimeMs)
      throw new Error('PANABOT_FILE_CHANGED');
    return bytes.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

function decodeText(data: Buffer) {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw new Error('PANABOT_FILE_FORMAT');
  }
  if (text.includes('\0')) throw new Error('PANABOT_FILE_FORMAT');
  return text;
}

function describeCsv(text: string): object {
  let rows = 0;
  const columns: { name: string; count: number; sum: number; min: number; max: number }[] = [];
  const sample: string[][] = [];
  csvParseRows(text, (cells, index) => {
    if (cells.length > 256) throw new Error('PANABOT_FILE_FORMAT');
    if (index === 0) {
      for (const name of cells)
        columns.push({ count: 0, max: -Infinity, min: Infinity, name, sum: 0 });
      return null;
    }
    rows++;
    if (sample.length < 5) sample.push(cells);
    for (let i = 0; i < Math.min(cells.length, columns.length); i++) {
      const value = cells[i].trim();
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) continue;
      const number = Number(value);
      if (!Number.isFinite(number)) continue;
      const column = columns[i];
      column.count++;
      column.sum += number;
      column.min = Math.min(column.min, number);
      column.max = Math.max(column.max, number);
    }
    return null;
  });
  return {
    columns: columns.map((column) => (column.count ? column : { name: column.name })),
    rows,
    sample,
  };
}

export interface AttachmentMediaPart {
  dataUrl: string;
  mimeType: string;
  name: string;
}

export class PanabotFiles {
  private readonly directory: string;
  constructor(scopeDirectory: string) {
    this.directory = nodePath.join(scopeDirectory, 'files');
  }

  path(id: string, kind: 'attachment' | 'report') {
    return nodePath.join(this.directory, readId(id) + (kind === 'report' ? '.txt' : '.attachment'));
  }

  private async write(
    id: string,
    kind: 'attachment' | 'report',
    data: Buffer,
    name?: string,
    allowBinary = false,
  ) {
    await mkdir(this.directory, { mode: 0o700, recursive: true });
    const filePath =
      name === undefined
        ? this.path(id, kind)
        : this.reportPath({ id, name, namedFile: true }, allowBinary);
    if (name !== undefined)
      await mkdir(nodePath.dirname(filePath), { mode: 0o700, recursive: true });
    const handle = await open(filePath, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (error) {
      await rm(filePath, { force: true });
      throw error;
    }
  }

  async importSelected(
    filePath: string,
    expected?: FileIdentity,
    folder?: string,
  ): Promise<PanabotAttachment> {
    const name = nodePath.basename(filePath);
    if (!attachmentExtensions.includes(nodePath.extname(name).toLowerCase().slice(1)))
      throw new Error('PANABOT_FILE_FORMAT');
    const data = await readBytes(filePath, binaryType(name) ? binaryLimit : maximumBytes, expected);
    return this.importAttachment(name, data, folder);
  }

  async importDropped({ bytes, name }: PanabotDroppedFile): Promise<PanabotAttachment> {
    // A renderer supplies only file content. Never resolve a renderer-supplied path.
    if (typeof name !== 'string' || !validOutputName(name, true) || !(bytes instanceof Uint8Array))
      throw new Error('PANABOT_FILE_FORMAT');
    if (bytes.byteLength > (binaryType(name) ? binaryLimit : maximumBytes))
      throw new Error('PANABOT_FILE_SIZE');
    return this.importAttachment(name, Buffer.from(bytes));
  }

  private async importAttachment(name: string, data: Buffer, folder?: string) {
    const mime = binaryType(name);
    if (mime) verifyBinary(mime, data);
    else decodeText(data);
    return this.attachment(name, data, folder);
  }

  async importBrowserExcerpt(origin: string, text: string) {
    const data = Buffer.from(JSON.stringify({ selectedText: text, sourceOrigin: origin }), 'utf8');
    return this.attachment('Browser-' + new URL(origin).hostname.slice(0, 150) + '.txt', data);
  }

  private async attachment(
    name: string,
    data: Buffer,
    folder?: string,
  ): Promise<PanabotAttachment> {
    const id = randomUUID();
    await this.write(id, 'attachment', data);
    return {
      createdAt: Date.now(),
      ...(folder && { folder }),
      id,
      name,
      size: data.length,
    };
  }

  async excerpt(file: PanabotAttachment): Promise<string> {
    const mime = binaryType(file.name);
    if (mime) {
      const bytes = await this.attachmentBytes(file.id);
      return redactSensitiveText(await this.binaryPreview(file, bytes));
    }
    const text = await this.content(file.id);
    const csv = nodePath.extname(file.name).toLowerCase() === '.csv';
    const content = csv ? JSON.stringify(describeCsv(text)) : text;
    const limit = 16_000;
    return redactSensitiveText(
      JSON.stringify({
        content: content.slice(0, limit),
        format: csv ? 'local CSV statistics and sample' : 'text',
        file: file.id,
        name: file.name,
        truncated: content.length > limit,
      }),
    );
  }

  async mediaPart(file: PanabotAttachment): Promise<AttachmentMediaPart | undefined> {
    const mime = binaryType(file.name);
    if (
      !mime ||
      (!mime.startsWith('image/') && !mime.startsWith('video/') && !mime.startsWith('audio/'))
    ) {
      return undefined;
    }
    const bytes = await this.attachmentBytes(file.id);
    if (bytes.byteLength > 8 * 1024 * 1024) return undefined;
    return {
      dataUrl: `data:${mime};base64,${bytes.toString('base64')}`,
      mimeType: mime,
      name: file.name,
    };
  }

  async content(id: string): Promise<string> {
    return decodeText(await readBytes(this.path(id, 'attachment'), maximumBytes));
  }

  async binaryPreview(file: PanabotAttachment, bytes: Buffer): Promise<string> {
    const type = binaryType(file.name);
    if (type === 'application/zip') {
      const entries: { bytes: number; name: string }[] = [];
      try {
        unzipSync(bytes, {
          filter(entry) {
            if (entries.length >= 2000) throw new Error('PANABOT_FILE_LIMIT');
            entries.push({ bytes: entry.originalSize, name: entry.name.slice(0, 400) });
            return false;
          },
        });
      } catch {
        throw new Error('PANABOT_FILE_FORMAT');
      }
      return JSON.stringify({ entries, file: file.name, format: 'zip_manifest' }, null, 2);
    }
    if (type === 'application/pdf') {
      const { pdfTextPreview } = await import('@lobechat/file-loaders/src/loaders/pdf');
      try {
        const { pages, text, truncated } = await pdfTextPreview(bytes);
        return JSON.stringify({ file: file.name, format: 'pdf_text', pages, text, truncated });
      } catch {
        throw new Error('PANABOT_FILE_FORMAT');
      }
    }
    return JSON.stringify({ bytes: file.size, file: file.name, format: 'media', type });
  }

  reportPath(file: { id: string; name: string; namedFile?: boolean }, allowBinary = false) {
    if (!file.namedFile) return this.path(file.id, 'report');
    if (!validOutputName(file.name, allowBinary)) throw new Error('PANABOT_OUTPUT_TYPE');
    return nodePath.join(this.directory, readId(file.id), file.name);
  }

  async reportBytes(file: PanabotAttachment & { namedFile?: boolean }) {
    const mime = binaryType(file.name);
    const data = await readBytes(
      this.reportPath(file, Boolean(mime)),
      mime ? binaryLimit : maximumBytes,
    );
    if (!mime) decodeText(data);
    return data;
  }

  async discardReport(file: PanabotArtifact) {
    const mime = binaryType(file.name);
    const filePath = this.reportPath(file, Boolean(mime));
    await rm(filePath, { force: true });
    if (file.namedFile) await rmdir(nodePath.dirname(filePath)).catch(() => {});
  }

  async attachmentBytes(id: string) {
    return readBytes(this.path(id, 'attachment'), binaryLimit);
  }

  async report(runId: string, result: string, name?: string): Promise<PanabotArtifact> {
    const data = Buffer.from(result, 'utf8');
    const id = randomUUID();
    await this.write(id, 'report', data, name);
    return {
      createdAt: Date.now(),
      id,
      name: name ?? 'Report-' + runId.slice(0, 8) + '.txt',
      ...(name !== undefined && { namedFile: true }),
      runId,
      size: data.length,
    };
  }

  async binaryArtifact(runId: string, name: string, data: Buffer): Promise<PanabotArtifact> {
    if (!validOutputName(name, true)) throw new Error('PANABOT_OUTPUT_TYPE');
    if (data.byteLength > binaryLimit) throw new Error('PANABOT_FILE_SIZE');
    const mime = binaryType(name);
    if (mime) verifyBinary(mime, data);
    const id = randomUUID();
    await this.write(id, 'report', data, name, true);
    return {
      createdAt: Date.now(),
      id,
      name,
      namedFile: true,
      runId,
      size: data.length,
    };
  }

  async discard(id: string, kind: 'attachment' | 'report') {
    await rm(this.path(id, kind), { force: true });
  }
}
