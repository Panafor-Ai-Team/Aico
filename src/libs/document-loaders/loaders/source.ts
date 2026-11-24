import { readFile } from 'node:fs/promises';

export type ChunkSource = Uint8Array | { filePath: string };

export const readChunkText = async (source: ChunkSource): Promise<string> => {
  if (!('filePath' in source)) return new TextDecoder().decode(source);

  const text = await readFile(source.filePath, 'utf8');
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
};

export const readChunkBuffer = async (source: ChunkSource | Blob | string): Promise<Buffer> => {
  if (typeof source === 'string') return Buffer.from(source);
  if ('filePath' in source) return readFile(source.filePath);
  if ('arrayBuffer' in source) return Buffer.from(await source.arrayBuffer());
  return Buffer.from(source.buffer, source.byteOffset, source.byteLength);
};
