import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import path from 'node:path';

import { isMap, parseDocument } from 'yaml';

import type { SkillImportPreview } from '~common/panabot/integrations';

const failure = 'PANABOT_SKILL_FILE';
const maxBytes = 136 * 1024;

export function readSelectedSkill(file: string): SkillImportPreview {
  if (path.extname(file).toLowerCase() !== '.md') throw new Error(failure);
  const fd = openSync(
    file,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  let text: string;
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || !info.size || info.size > maxBytes) throw new Error(failure);
    const bytes = Buffer.alloc(info.size + 1);
    try {
      const length = readSync(fd, bytes, 0, bytes.length, 0);
      if (length !== info.size) throw new Error(failure);
      text = new TextDecoder('utf-8', { fatal: true })
        .decode(bytes.subarray(0, length))
        .replaceAll(/\r\n?/g, '\n');
    } finally {
      bytes.fill(0);
    }
  } finally {
    closeSync(fd);
  }
  if (/\p{Cc}/u.test(text.replaceAll(/[\n\t]/g, ''))) throw new Error(failure);
  let name = '';
  let description = '';
  if (/^---[ \t]*\n/.test(text)) {
    const lines = text.split('\n');
    const end = lines.findIndex((line, i) => i > 0 && /^---[ \t]*$/.test(line));
    if (end < 1) throw new Error(failure);
    const header = lines.slice(1, end).join('\n');
    if (header.length > 8192) throw new Error(failure);
    const document = parseDocument(header, {
      prettyErrors: false,
      schema: 'failsafe',
      strict: true,
      uniqueKeys: true,
    });
    if (
      document.errors.length ||
      document.warnings.length ||
      (document.contents && !isMap(document.contents))
    )
      throw new Error(failure);
    for (const field of ['name', 'description'] as const) {
      const value = document.get(field);
      if (value === undefined) continue;
      if (typeof value !== 'string') throw new Error(failure);
      if (field === 'name') name = value.trim();
      else description = value.trim();
    }
    text = lines.slice(end + 1).join('\n');
  }
  const body = text.trim();
  const heading = /^#\s+([^\n]+)/m.exec(body)?.[1].trim();
  const stem = path.basename(file, path.extname(file));
  if (!name)
    name = heading || (stem.toUpperCase() === 'SKILL' ? path.basename(path.dirname(file)) : stem);
  if (!name.trim() || name.length > 180 || /\p{Cc}/u.test(name) || !body) throw new Error(failure);
  const content = description ? description + '\n\n' + body : body;
  if (content.length > 32_000) throw new Error(failure);
  return { content, name };
}
