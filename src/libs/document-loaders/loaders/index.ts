import { convertIpynbToMarkdown, scrubIpynbFallbackText } from '@lobechat/file-loaders';

import { SUPPORT_TEXT_LIST } from '../file';
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from '../splitter';
import { type DocumentChunk, type FileLoaderType } from '../types';
import { CodeLoader } from './code';
import { CsVLoader } from './csv';
import { DocLoader } from './doc';
import { DocxLoader } from './docx';
import { EPubLoader } from './epub';
import { LatexLoader } from './latex';
import { MarkdownLoader } from './markdown';
import { PdfLoader } from './pdf';
import { PPTXLoader } from './pptx';
import { type ChunkSource, readChunkText } from './source';
import { TextLoader } from './txt';

export type { ChunkSource } from './source';

class DocumentLoaderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentLoaderError';
  }
}

export class ChunkingLoader {
  partitionContent = async (filename: string, content: ChunkSource): Promise<DocumentChunk[]> => {
    try {
      const type = this.getType(filename?.toLowerCase());

      switch (type) {
        case 'code': {
          const ext = filename.split('.').pop();
          return await CodeLoader(await readChunkText(content), ext!);
        }

        case 'ppt': {
          return await PPTXLoader(content);
        }

        case 'latex': {
          return await LatexLoader(await readChunkText(content));
        }

        case 'pdf': {
          return await PdfLoader(content);
        }

        case 'markdown': {
          return await MarkdownLoader(await readChunkText(content));
        }

        case 'docx': {
          return await DocxLoader(content);
        }

        case 'doc': {
          return await DocLoader(content);
        }

        case 'text': {
          return await TextLoader(await readChunkText(content));
        }

        case 'csv': {
          return await CsVLoader(await readChunkText(content));
        }

        case 'epub': {
          return await EPubLoader(content);
        }

        case 'ipynb': {
          // Notebook JSON → markdown so chunks carry semantic text instead
          // of base64 payloads; non-nbformat-v4 files fall back to raw text.
          const txt = await readChunkText(content);
          const markdown = convertIpynbToMarkdown(txt);
          return markdown === null
            ? await TextLoader(scrubIpynbFallbackText(txt))
            : await MarkdownLoader(markdown);
        }

        default: {
          throw new Error(
            `Unsupported file type [${type}], please check your file is supported, or create report issue here: https://github.com/lobehub/lobe-chat/discussions/3550`,
          );
        }
      }
    } catch (e) {
      throw new DocumentLoaderError((e as Error).message);
    }
  };

  private getType = (filename: string): FileLoaderType | undefined => {
    if (filename.endsWith('pptx')) {
      return 'ppt';
    }

    if (filename.endsWith('docx')) {
      return 'docx';
    }

    if (filename.endsWith('doc')) {
      return 'doc';
    }

    if (filename.endsWith('pdf')) {
      return 'pdf';
    }

    if (filename.endsWith('tex')) {
      return 'latex';
    }

    if (filename.endsWith('md') || filename.endsWith('mdx')) {
      return 'markdown';
    }

    if (filename.endsWith('csv')) {
      return 'csv';
    }

    if (filename.endsWith('epub')) {
      return 'epub';
    }

    if (filename.endsWith('ipynb')) {
      return 'ipynb';
    }

    const ext = filename.split('.').pop();

    if (ext && SUPPORTED_LANGUAGES.includes(ext as SupportedLanguage)) {
      return 'code';
    }

    if (ext && SUPPORT_TEXT_LIST.includes(ext)) return 'text';
  };
}
