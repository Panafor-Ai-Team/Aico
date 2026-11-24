import { splitText } from '../../splitter';
import { type DocumentChunk } from '../../types';
import { loaderConfig } from '../config';
import { type ChunkSource, readChunkBuffer } from '../source';

export const DocxLoader = async (source: Blob | string | ChunkSource): Promise<DocumentChunk[]> => {
  const mammoth = await import('mammoth');

  const result = await mammoth.extractRawText(
    typeof source !== 'string' && 'filePath' in source
      ? { path: source.filePath }
      : { buffer: await readChunkBuffer(source) },
  );
  return splitText(result.value, loaderConfig);
};
