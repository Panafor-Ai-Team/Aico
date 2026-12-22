import {
  MAX_ASSISTANT_SOURCE_LENGTH,
  validAssistantSource,
} from '@lobechat/utils/orgAssistantSource';

// At most three UTF-8 bytes per UTF-16 code unit, plus an optional BOM.
// Decode locally so no file identifier, path, binary or personal storage grant
// reaches the server. The user reviews plain text before publishing.
export const fileByteLimit = MAX_ASSISTANT_SOURCE_LENGTH * 3 + 3;
export async function readReferenceFile(
  file: Pick<File, 'name' | 'size' | 'arrayBuffer' | 'type'>,
) {
  if (
    !/\.(?:txt|md)$/i.test(file.name) ||
    !['', 'text/plain', 'text/markdown', 'text/x-markdown'].includes(file.type) ||
    file.size <= 0 ||
    file.size > fileByteLimit
  )
    throw new Error('INVALID_ASSISTANT_SOURCE');
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength !== file.size) throw new Error('INVALID_ASSISTANT_SOURCE');
  const content = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  if (!validAssistantSource(content) || !content.trim())
    throw new Error('INVALID_ASSISTANT_SOURCE');
  return content;
}
