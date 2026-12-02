import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PanabotRepository } from '../repository';
import { readSelectedSkill } from './skillMarkdown';

describe('user-selected SKILL.md import', () => {
  let directory: string;
  let file: string;
  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'panabot-skill-'));
    file = path.join(directory, 'SKILL.md');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(directory, { recursive: true, force: true });
  });
  it('previews a benign skill and preserves assignment and optimistic revision when explicitly saved', () => {
    const content =
      '---\nname: meeting-notes\ndescription: >\n  Write concise meeting\n  notes.\nlicense: MIT\n---\n# Notes\n\nList decisions and owners.\n';
    writeFileSync(file, '\uFEFF' + content.replaceAll('\n', '\r\n'));
    const preview = readSelectedSkill(file);
    expect(preview).toEqual({
      name: 'meeting-notes',
      content: 'Write concise meeting notes.\n\n# Notes\n\nList decisions and owners.',
    });
    const repo = new PanabotRepository(directory, { ownerKey: 'reader', organizationId: null });
    try {
      expect(repo.snapshot().skills).toEqual([]);
      const bot = repo.execute({
        type: 'saveBot',
        commandId: randomUUID(),
        name: 'Notes',
        model: 'fixture',
        instructions: '',
      }).bots[0];
      const saved = repo.execute({
        type: 'saveSkill',
        commandId: randomUUID(),
        ...preview,
        botIds: [bot.id],
      }).skills[0];
      expect(saved).toMatchObject({ ...preview, botIds: [bot.id], revision: 1 });
      expect(
        repo.execute({
          type: 'saveSkill',
          id: saved.id,
          expectedRevision: 1,
          commandId: randomUUID(),
          ...preview,
          name: 'Team notes',
          botIds: [bot.id],
        }).skills[0].revision,
      ).toBe(2);
    } finally {
      repo.close();
    }
  });
  it('imports only the selected document; commands, sibling files and remote links remain inert text', () => {
    const marker = path.join(directory, 'executed');
    writeFileSync(
      path.join(directory, 'helper.cjs'),
      "require('node:fs').writeFileSync(" + JSON.stringify(marker) + ",'unexpected')",
    );
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    writeFileSync(
      file,
      '---\nname: notes\ncustom: { command: "node helper.cjs" }\n---\nRead [notes](https://example.invalid/notes) and [helper](./helper.cjs).',
    );
    expect(readSelectedSkill(file).content).toBe(
      'Read [notes](https://example.invalid/notes) and [helper](./helper.cjs).',
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(existsSync(marker)).toBe(false);
    expect(() => readSelectedSkill(path.join(directory, 'helper.cjs'))).toThrow(
      'PANABOT_SKILL_FILE',
    );
  });
  it('supports plain Markdown and rejects invalid UTF-8, nested or tagged names, oversize and malformed front matter', () => {
    writeFileSync(file, '# مباحث جلسه\n\nیادداشت‌ها را مرتب کن.');
    expect(readSelectedSkill(file).name).toBe('مباحث جلسه');
    for (const invalid of [
      Buffer.from([0xff]),
      '# Hi\u0000',
      '---\nname: a\n# missing terminator',
      '---\nname: [nested]\n---\nbody',
      '---\nname: one\nname: two\n---\nbody',
      '---\nname: !<tag:yaml.org,2002:js/function> bad\n---\nbody',
      'a'.repeat(32_001),
      'x'.repeat(140_000),
    ]) {
      writeFileSync(file, invalid);
      expect(() => readSelectedSkill(file)).toThrow();
    }
    if (process.platform !== 'win32') {
      const link = path.join(directory, 'linked.md');
      symlinkSync(file, link);
      expect(() => readSelectedSkill(link)).toThrow();
    }
  });
});
