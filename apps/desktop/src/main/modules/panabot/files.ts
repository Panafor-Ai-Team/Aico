import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, rm, rmdir } from 'node:fs/promises';
import nodePath from 'node:path';

import { csvParseRows } from 'd3-dsv';

import type { PanabotArtifact, PanabotAttachment } from '~common/panabot/contracts';

import { readId } from './validation';

export const maximumBytes = 2 * 1024 * 1024;
export interface FileIdentity {
  dev: number;
  ino: number;
  mtimeMs: number;
  size: number;
}
export const textExtensions = ['txt', 'md', 'csv', 'tsv', 'json', 'log'];

export function validOutputName(name: string) {
  return (
    name.length > 0 &&
    Buffer.byteLength(name) <= 200 &&
    name === name.trim() &&
    !name.startsWith('.') &&
    !/[<>:"/\\|?*\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/u.test(name) &&
    !/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/iu.test(name) &&
    textExtensions.includes(nodePath.extname(name).toLowerCase().slice(1))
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

async function readTextFile(path: string, expected?: FileIdentity) {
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
    if (!stat.isFile() || stat.size > maximumBytes) throw new Error('PANABOT_FILE_SIZE');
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
    const data = bytes.subarray(0, offset);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch {
      throw new Error('PANABOT_FILE_FORMAT');
    }
    if (text.includes('\0')) throw new Error('PANABOT_FILE_FORMAT');
    return { data, text };
  } finally {
    await handle.close();
  }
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
    // d3 skips null callback results. Only the five preview records stay in memory.
    return null;
  });
  return {
    columns: columns.map((column) => (column.count ? column : { name: column.name })),
    rows,
    sample,
  };
}

export class PanabotFiles {
  private readonly directory: string;
  constructor(scopeDirectory: string) {
    this.directory = nodePath.join(scopeDirectory, 'files');
  }

  path(id: string, kind: 'attachment' | 'report') {
    return nodePath.join(this.directory, readId(id) + (kind === 'report' ? '.txt' : '.attachment'));
  }

  private async write(id: string, kind: 'attachment' | 'report', data: Buffer, name?: string) {
    await mkdir(this.directory, { mode: 0o700, recursive: true });
    const path =
      name === undefined ? this.path(id, kind) : this.reportPath({ id, name, namedFile: true });
    if (name !== undefined) await mkdir(nodePath.dirname(path), { mode: 0o700 });
    const handle = await open(path, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }
  }

  async importSelected(path: string, expected?: FileIdentity): Promise<PanabotAttachment> {
    const name = nodePath.basename(path);
    if (!textExtensions.includes(nodePath.extname(name).toLowerCase().slice(1)))
      throw new Error('PANABOT_FILE_FORMAT');
    const { data } = await readTextFile(path, expected);
    return this.attachment(name, data);
  }

  async importBrowserExcerpt(origin: string, text: string) {
    const data = Buffer.from(JSON.stringify({ selectedText: text, sourceOrigin: origin }), 'utf8');
    return this.attachment('Browser-' + new URL(origin).hostname.slice(0, 150) + '.txt', data);
  }

  private async attachment(name: string, data: Buffer): Promise<PanabotAttachment> {
    const id = randomUUID();
    await this.write(id, 'attachment', data);
    return { createdAt: Date.now(), id, name, size: data.length };
  }

  async excerpt(file: PanabotAttachment): Promise<string> {
    const { text } = await readTextFile(this.path(file.id, 'attachment'));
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

  async content(id: string): Promise<string> {
    return (await readTextFile(this.path(id, 'attachment'))).text;
  }

  reportPath(file: { id: string; name: string; namedFile?: boolean }) {
    if (!file.namedFile) return this.path(file.id, 'report');
    if (!validOutputName(file.name)) throw new Error('PANABOT_OUTPUT_TYPE');
    return nodePath.join(this.directory, readId(file.id), file.name);
  }

  async reportBytes(file: PanabotAttachment & { namedFile?: boolean }) {
    return (await readTextFile(this.reportPath(file))).data;
  }

  async discardReport(file: PanabotArtifact) {
    const path = this.reportPath(file);
    await rm(path, { force: true });
    if (file.namedFile) await rmdir(nodePath.dirname(path));
  }

  async attachmentBytes(id: string) {
    return (await readTextFile(this.path(id, 'attachment'))).data;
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

  async discard(id: string, kind: 'attachment' | 'report') {
    await rm(this.path(id, kind), { force: true });
  }
}
