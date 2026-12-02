import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkWave, NativeDictation } from './speech';

let temp: string;
beforeEach(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), 'panabot-voice-test-'));
});
afterEach(async () => {
  await rm(temp, { force: true, recursive: true });
});
describe('optional local Whisper', () => {
  it('leaves a missing installation unavailable and refuses unverified model bytes', async () => {
    const voice = new NativeDictation([], path.join(temp, 'pack'));
    expect(await voice.status()).toEqual({ engine: false, model: false });
    const wrong = path.join(temp, 'wrong.bin');
    await writeFile(wrong, 'unknown');
    await expect(voice.install(wrong, () => {})).rejects.toThrow('PANABOT_VOICE_MODEL');
    expect(await readdir(temp)).toEqual(['wrong.bin']);
  });

  it('rejects non-WAV and oversized IPC payloads before opening a local process', async () => {
    const voice = new NativeDictation([], temp);
    expect(() => checkWave(Buffer.alloc(44))).toThrow('PANABOT_VOICE_AUDIO');
    expect(() => checkWave(Buffer.alloc(2_100_000))).toThrow('PANABOT_VOICE_AUDIO');
    await expect(
      voice.transcribe(Buffer.alloc(4000), 'fa', new AbortController().signal),
    ).rejects.toThrow('PANABOT_VOICE_AUDIO');
  });

  it.skipIf(
    !process.env.PANABOT_TEST_WHISPER_CLI ||
      !process.env.PANABOT_TEST_WHISPER_MODEL ||
      !process.env.PANABOT_TEST_WHISPER_WAV,
  )(
    'transcribes a provisioned synthetic WAV using the pinned multilingual model',
    async () => {
      const voice = new NativeDictation([process.env.PANABOT_TEST_WHISPER_CLI!], temp);
      await voice.install(process.env.PANABOT_TEST_WHISPER_MODEL!, () => {});
      const signal = new AbortController().signal;
      const text = await voice.transcribe(
        await readFile(process.env.PANABOT_TEST_WHISPER_WAV!),
        'en',
        signal,
      );
      expect(text.toLowerCase()).toContain('meeting');
      expect(text.toLowerCase()).toContain('monday');
      expect(await readdir(temp)).toEqual(['ggml-tiny-q5_1.bin']);
    },
    120_000,
  );
});
