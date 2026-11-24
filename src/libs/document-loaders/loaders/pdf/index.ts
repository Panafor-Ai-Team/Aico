import { splitPdf } from '../../splitter';
import { type DocumentChunk } from '../../types';
import { loaderConfig } from '../config';
import { type ChunkSource, readChunkBuffer } from '../source';

export const PdfLoader = async (source: Blob | ChunkSource): Promise<DocumentChunk[]> => {
  const pdfParse = (await import('pdf-parse')).default;

  const buffer = await readChunkBuffer(source);
  const data = await pdfParse(buffer);

  // Split into physical pages using form feed (\f),
  // then recursively chunk each page's text while preserving page numbers.
  return splitPdf(data.text, loaderConfig);
};
