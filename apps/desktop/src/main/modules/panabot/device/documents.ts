import path from 'node:path';

import { createFileTool, requestedFile } from '../fileTools';
import type { ComputerTool } from './computer';
import { saveNativeOutput } from './output';

export const createDocumentTool = {
  function: {
    description:
      'Create a new UTF-8 .txt file in the user’s Documents folder when they ask to save a text file there. Use a filename without a path. Existing files cannot be replaced.',
    name: 'desktop_create_text_document',
    parameters: createFileTool.function.parameters,
  },
  type: 'function',
} satisfies ComputerTool;

export async function createTextDocument(directory: string, args: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const { content, name } = requestedFile(args);
  if (path.extname(name).toLowerCase() !== '.txt') throw new Error('PANABOT_TOOL_INPUT');
  try {
    await saveNativeOutput(
      path.join(directory, name),
      '.txt',
      Buffer.from(content, 'utf8'),
      () => signal.throwIfAborted(),
      { overwrite: false },
    );
  } catch (error) {
    signal.throwIfAborted();
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw new Error('PANABOT_OUTPUT_EXISTS', { cause: error });
    if (['EACCES', 'ENOENT', 'ENOSPC', 'ENOTDIR', 'EPERM', 'EROFS'].includes(code ?? ''))
      throw new Error('PANABOT_DOCUMENTS_UNWRITABLE', { cause: error });
    throw error;
  }
  return name;
}
