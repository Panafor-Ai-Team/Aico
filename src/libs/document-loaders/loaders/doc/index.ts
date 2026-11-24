import { splitText } from '../../splitter';
import { type DocumentChunk } from '../../types';
import { loaderConfig } from '../config';
import { type ChunkSource, readChunkBuffer } from '../source';

export const DocLoader = async (content: ChunkSource): Promise<DocumentChunk[]> => {
  const WordExtractor = (await import('word-extractor')).default;

  const extractor = new WordExtractor();
  const doc = await extractor.extract(
    'filePath' in content ? content.filePath : await readChunkBuffer(content),
  );

  return splitText(doc.getBody(), loaderConfig);
};
