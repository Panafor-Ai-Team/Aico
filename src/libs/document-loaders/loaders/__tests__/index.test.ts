import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { ChunkingLoader } from '../index';
import { readChunkBuffer } from '../source';

const fixturePath = (format: 'doc' | 'docx') =>
  path.join(
    __dirname,
    '../../../../../packages/file-loaders/src/loaders',
    format,
    'fixtures',
    `test.${format}`,
  );

const fixture = (format: 'doc' | 'docx') => fs.readFileSync(fixturePath(format));

describe('ChunkingLoader Word documents', () => {
  it('chunks a legacy .doc file (regression: must not use the docx/mammoth loader)', async () => {
    const chunks = await new ChunkingLoader().partitionContent('test.doc', fixture('doc'));

    expect(chunks).not.toHaveLength(0);
    // word-extractor output asserts the legacy OLE binary was parsed
    expect(chunks.some((c) => c.pageContent.length > 0)).toBe(true);
  });

  it('chunks a .docx file via the docx loader', async () => {
    const chunks = await new ChunkingLoader().partitionContent('test.docx', fixture('docx'));

    expect(chunks).not.toHaveLength(0);
    expect(chunks.some((c) => c.pageContent.length > 0)).toBe(true);
  });
});

describe('chunk source representations', () => {
  it.each(['doc', 'docx'] as const)(
    'produces the same chunks from a staged %s and its byte view',
    async (format) => {
      const loader = new ChunkingLoader();
      const onDisk = await loader.partitionContent(`file.${format}`, {
        filePath: fixturePath(format),
      });
      const inMemory = await loader.partitionContent(`file.${format}`, fixture(format));
      expect(onDisk).toEqual(inMemory);
    },
  );

  it('provides binary parsers the original backing buffer and byte range', async () => {
    const bytes = Uint8Array.from([10, 20, 30, 40]);
    const buffer = await readChunkBuffer(bytes.subarray(1, 3));
    expect(buffer.buffer).toBe(bytes.buffer);
    expect([...buffer]).toEqual([20, 30]);
  });

  it('partitions a staged EPUB directly without writing a second temporary file', async () => {
    const filePath = path.join(__dirname, '../epub/__tests__/demo.epub');
    const chunks = await new ChunkingLoader().partitionContent('book.epub', { filePath });
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((chunk) => chunk.metadata.source === filePath)).toBe(true);
  });
});
