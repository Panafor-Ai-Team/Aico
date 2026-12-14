import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { SkillParseError } from './errors';
import { createSkillZipFilter, SkillParser } from './parser';

// Exercise declared limits directly. fflate rejects inconsistent headers and
// excessive compression ratios before it calls the application filter.
const declared = (sizeMiB: number) => ({
  compression: 8,
  name: 'edge.bin',
  originalSize: sizeMiB * 1024 * 1024,
  size: 1024 * 1024,
});

describe('parseZipPackage unzip limits (T-29 regression)', () => {
  const parser = new SkillParser();
  const skillMd = '---\nname: bomb\ndescription: zip bomb\n---\ncontent';

  // Rejection is captured manually instead of `rejects.toThrow`: a resolved
  // ParsedZipSkill holds resource Buffers whose pretty-printed assertion diff
  // would bloat the test worker.
  const captureError = (zipped: Uint8Array) =>
    parser.parseZipPackage(Buffer.from(zipped)).catch((error: unknown) => error);

  it('rejects a single file over the extracted-size limit', () => {
    expect(() => createSkillZipFilter()(declared(65))).toThrow(/single-file limit/);
  });

  it('rejects a cumulative extracted size over the total limit', () => {
    const filter = createSkillZipFilter();
    filter(declared(50));
    filter(declared(50));
    expect(() => filter(declared(50))).toThrow(/total extracted size limit/);
  });

  it('rejects stored entries when the sizes disagree', () => {
    expect(() =>
      createSkillZipFilter()({ ...declared(1), compression: 0, originalSize: 0 }),
    ).toThrow(SkillParseError);
  });

  it(
    'should reject a ZIP with more entries than the file-count limit',
    { timeout: 30_000 },
    async () => {
      // level: 0 stores entries instead of deflating them, keeping this
      // 50k-entry fixture cheap on slow CI workers.
      const files: Record<string, Uint8Array> = { 'SKILL.md': strToU8(skillMd) };
      for (let i = 0; i < 50_000; i += 1) files[`f${i}.txt`] = strToU8('x');
      const zipped = zipSync(files, { level: 0 });

      const error = await captureError(zipped);
      expect(error).toBeInstanceOf(SkillParseError);
      expect((error as Error).message).toMatch(/file-count limit/);
    },
  );

  it('accepts the exact single-file and total size limits', () => {
    const filter = createSkillZipFilter();
    expect(filter(declared(64))).toBe(true);
    expect(filter(declared(64))).toBe(true);
  });

  it('extracts a valid archive and rejects an invalid one', async () => {
    const zipped = zipSync({ 'SKILL.md': strToU8(skillMd), 'edge.bin': strToU8('x') });
    const result = await parser.parseZipPackage(Buffer.from(zipped));
    expect(result.manifest.name).toBe('bomb');
    expect(result.resources.has('edge.bin')).toBe(true);
    expect(await captureError(zipped.slice(0, 10))).toBeInstanceOf(SkillParseError);
  });
});
