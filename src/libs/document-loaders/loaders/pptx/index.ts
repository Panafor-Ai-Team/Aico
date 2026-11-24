import { type DocumentChunk } from '../../types';
import { type ChunkSource, readChunkBuffer } from '../source';

export const PPTXLoader = async (source: Blob | string | ChunkSource): Promise<DocumentChunk[]> => {
  const { parseOfficeAsync } = await import('officeparser');

  const text = await parseOfficeAsync(
    typeof source !== 'string' && 'filePath' in source
      ? source.filePath
      : await readChunkBuffer(source),
  );

  return [
    {
      metadata: {},
      pageContent: text,
    },
  ];
};
