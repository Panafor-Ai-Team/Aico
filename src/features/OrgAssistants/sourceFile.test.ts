// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { fileByteLimit, readReferenceFile } from './sourceFile';

const file = (source: string | Uint8Array, name = 'report.md', type = 'text/markdown') => {
  const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source;
  return {
    name,
    type,
    size: bytes.byteLength,
    arrayBuffer: vi.fn(async () => new Uint8Array(bytes).buffer),
  };
};

describe('organization reference import', () => {
  it('preserves Unicode and Markdown as text without fetching links', async () => {
    const text = '# پیش‌نویس\nRésumé\t工作\n[link](https://example.invalid)';
    await expect(readReferenceFile(file(text))).resolves.toBe(text);
    await expect(
      readReferenceFile(file('a'.repeat(8000), 'ref.TXT', 'text/plain')),
    ).resolves.toHaveLength(8000);
  });
  it('rejects oversized input before reading the file', async () => {
    const input = file('a'.repeat(fileByteLimit + 1));
    await expect(readReferenceFile(input)).rejects.toThrow();
    expect(input.arrayBuffer).not.toHaveBeenCalled();
  });
  it('rejects binary, malformed, truncated, unsupported and oversized text without silently trimming', async () => {
    for (const input of [
      file('x', 'report.md.exe', 'text/plain'),
      file('x', 'report.md', 'text/html'),
      file('a'.repeat(8001)),
      file('a\u0000b'),
      file('\t\r\n '),
      file(''),
      file(Uint8Array.of(0xc0, 0x80)),
      file(Uint8Array.of(0xe2, 0x82)),
      { ...file('changed'), size: 8 },
    ])
      await expect(readReferenceFile(input)).rejects.toThrow();
  });
});
