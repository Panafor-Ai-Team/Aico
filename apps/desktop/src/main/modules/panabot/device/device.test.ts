import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nativePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PanabotFiles } from '../files';
import { createTextDocument } from './documents';
import { SelectedFolder } from './folder';
import { saveNativeOutput } from './output';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(nativePath.join(tmpdir(), 'panabot-device-'));
});
afterEach(async () => {
  await rm(directory, { force: true, recursive: true });
});

describe('native device files', () => {
  it('lists bounded eligible plain files, imports selected bytes, and rejects foreign handles', async () => {
    const work = nativePath.join(directory, 'work');
    await mkdir(work);
    await writeFile(nativePath.join(work, 'report.md'), 'A local note');
    await writeFile(nativePath.join(work, '.hidden.txt'), 'private');
    await writeFile(nativePath.join(work, 'photo.png'), 'binary');
    await mkdir(nativePath.join(work, 'nested'));
    await writeFile(nativePath.join(work, 'nested', 'second.txt'), 'nested');
    await symlink(nativePath.join(work, 'report.md'), nativePath.join(work, 'alias.txt'));
    const folder = await SelectedFolder.open(work);
    expect(folder.publicFolder.files.map((item) => item.name)).toEqual(['report.md']);
    expect(JSON.stringify(folder.publicFolder)).not.toContain(directory);
    const [file] = folder.publicFolder.files;
    await expect(folder.resolve('other-folder', file.id)).rejects.toThrow('PANABOT_FILE_HANDLE');
    const other = await SelectedFolder.open(work);
    await expect(other.resolve(folder.publicFolder.id, file.id)).rejects.toThrow();
    const selected = await folder.resolve(folder.publicFolder.id, file.id);
    const files = new PanabotFiles(nativePath.join(directory, 'scope'));
    const copy = await files.importSelected(selected.path, selected.identity);
    expect(await files.content(copy.id)).toBe('A local note');
    await writeFile(selected.path, 'A different version');
    await expect(files.importSelected(selected.path, selected.identity)).rejects.toThrow(
      'PANABOT_FILE_CHANGED',
    );
    await rm(selected.path);
    await symlink(nativePath.join(work, 'photo.png'), selected.path);
    await expect(folder.resolve(folder.publicFolder.id, file.id)).rejects.toThrow();
  });

  it('caps directory results without cataloging subfolders or arbitrary paths', async () => {
    for (let i = 0; i < 151; i++) await writeFile(nativePath.join(directory, i + '.txt'), 'sample');
    const folder = await SelectedFolder.open(directory);
    expect(folder.publicFolder.truncated).toBe(true);
    expect(folder.publicFolder.files).toHaveLength(150);
    await expect(folder.resolve(folder.publicFolder.id, '../external.csv')).rejects.toThrow();
  });

  it('creates text documents without traversing folders or replacing files', async () => {
    const signal = new AbortController().signal;
    const args = (name: string, content = 'نامۀ آزمایشی') => JSON.stringify({ content, name });
    const first = args('sample.txt');
    await expect(createTextDocument(directory, first, signal)).resolves.toBe('sample.txt');
    await expect(
      createTextDocument(directory, args('sample.txt', 'different'), signal),
    ).rejects.toThrow('PANABOT_OUTPUT_EXISTS');
    await expect(createTextDocument(directory, args('../outside.txt'), signal)).rejects.toThrow(
      'PANABOT_TOOL_INPUT',
    );
    await expect(createTextDocument(directory, args('sample.md'), signal)).rejects.toThrow(
      'PANABOT_TOOL_INPUT',
    );
    await expect(
      createTextDocument(directory, args('stopped.txt'), AbortSignal.abort(new Error('revoked'))),
    ).rejects.toThrow('revoked');
    expect(await readFile(nativePath.join(directory, 'sample.txt'), 'utf8')).toBe('نامۀ آزمایشی');
    expect(await readdir(directory)).toEqual(['sample.txt']);
  });

  it('publishes complete approved output and preserves existing files on interrupted consent', async () => {
    const output = nativePath.join(directory, 'report.txt');
    expect(await saveNativeOutput(output, '.txt', Buffer.from('ready'), () => {})).toBe(
      'report.txt',
    );
    await expect(
      saveNativeOutput(output, '.txt', Buffer.from('interrupted'), () => {
        throw new Error('revoked');
      }),
    ).rejects.toThrow('revoked');
    expect(await readFile(output, 'utf8')).toBe('ready');
    expect(await readdir(directory)).toEqual(['report.txt']);
    await saveNativeOutput(output, '.txt', Buffer.from('updated'), () => {});
    expect(await readFile(output, 'utf8')).toBe('updated');
    await expect(
      saveNativeOutput(nativePath.join(directory, 'other.bin'), '.txt', Buffer.from('x'), () => {}),
    ).rejects.toThrow();
    const pointer = nativePath.join(directory, 'linked.txt');
    await symlink(output, pointer);
    await expect(saveNativeOutput(pointer, '.txt', Buffer.from('x'), () => {})).rejects.toThrow();
  });
});
