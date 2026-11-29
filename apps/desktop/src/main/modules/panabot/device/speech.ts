import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import path from 'node:path';

// Official multilingual tiny model, ggml-org/whisper.cpp's ggerganov conversion.
export const voiceModel = {
  bytes: 32_152_673,
  name: 'ggml-tiny-q5_1.bin',
  sha256: '818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7',
};
export const supportedLanguages = new Set(['en', 'fa', 'fr']);
const maxSamples = 60 * 16000;

export function checkWave(value: unknown) {
  if (
    !(value instanceof Uint8Array) ||
    value.byteLength < 44 + 3200 ||
    value.byteLength > 44 + maxSamples * 2
  )
    throw new Error('PANABOT_VOICE_AUDIO');
  const wav = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (
    wav.toString('ascii', 0, 4) !== 'RIFF' ||
    wav.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
    wav.toString('ascii', 36, 40) !== 'data' ||
    wav.readUInt32LE(4) !== wav.length - 8 ||
    wav.readUInt32LE(16) !== 16 ||
    wav.readUInt16LE(20) !== 1 ||
    wav.readUInt16LE(22) !== 1 ||
    wav.readUInt32LE(24) !== 16000 ||
    wav.readUInt32LE(28) !== 32000 ||
    wav.readUInt16LE(32) !== 2 ||
    wav.readUInt16LE(34) !== 16 ||
    wav.readUInt32LE(40) !== wav.length - 44 ||
    wav.length % 2
  )
    throw new Error('PANABOT_VOICE_AUDIO');
  return wav;
}

async function verifiedModel(file: string) {
  const handle = await open(
    file,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== voiceModel.bytes) throw new Error('PANABOT_VOICE_MODEL');
    const data = Buffer.alloc(voiceModel.bytes);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw new Error('PANABOT_VOICE_MODEL');
      offset += bytesRead;
    }
    if (createHash('sha256').update(data).digest('hex') !== voiceModel.sha256)
      throw new Error('PANABOT_VOICE_MODEL');
    return data;
  } finally {
    await handle.close();
  }
}

export function engineCandidates(resources: string) {
  const windows = process.platform === 'win32';
  const name = windows ? 'whisper-cli.exe' : 'whisper-cli';
  return [
    path.join(resources, 'panabot', 'voice', name),
    ...(windows
      ? [path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'whisper.cpp', name)]
      : ['/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli', '/usr/bin/whisper-cli']),
  ];
}

export class NativeDictation {
  private checked?: { fingerprint: string; ok: boolean };
  private readonly modelFile: string;
  constructor(
    private readonly candidates: string[],
    private readonly directory: string,
  ) {
    this.modelFile = path.join(directory, voiceModel.name);
  }

  private async executable() {
    for (const candidate of this.candidates) {
      try {
        const canonical = await realpath(candidate);
        if (!(await lstat(canonical)).isFile()) continue;
        await access(canonical, constants.X_OK);
        return canonical;
      } catch {
        /* An optional platform installation may be absent. */
      }
    }
  }

  private async modelReady() {
    try {
      const stat = await lstat(this.modelFile);
      if (!stat.isFile() || stat.size !== voiceModel.bytes) return false;
      const fingerprint = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(',');
      if (this.checked?.fingerprint === fingerprint) return this.checked.ok;
      const ok = await verifiedModel(this.modelFile).then(
        () => true,
        () => false,
      );
      this.checked = { fingerprint, ok };
      return ok;
    } catch {
      return false;
    }
  }

  async status() {
    const [executable, model] = await Promise.all([this.executable(), this.modelReady()]);
    return { engine: Boolean(executable), model };
  }

  async install(selected: string, check: () => void) {
    const data = await verifiedModel(selected);
    check();
    await mkdir(this.directory, { mode: 0o700, recursive: true });
    const temporary = path.join(this.directory, randomUUID() + '.tmp');
    const handle = await open(temporary, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
      check();
      await rename(temporary, this.modelFile);
      this.checked = undefined;
    } finally {
      await rm(temporary, { force: true });
    }
  }

  async transcribe(wave: unknown, language: string, signal: AbortSignal) {
    const audio = checkWave(wave);
    if (!supportedLanguages.has(language)) throw new Error('PANABOT_VOICE_LANGUAGE');
    const executable = await this.executable();
    if (!executable || !(await this.modelReady())) throw new Error('PANABOT_VOICE_UNAVAILABLE');
    signal.throwIfAborted();
    // Fixed CLI arguments. PCM is piped from memory and the process emits only text.
    // Input "-" otherwise becomes Whisper's output prefix and suppresses the console callback.
    // A non-file prefix with all output formats disabled leaves stdout as the only transcript sink.
    const child = spawn(
      executable,
      [
        '-m',
        this.modelFile,
        '-l',
        language,
        '-f',
        '-',
        '-of',
        'panabot-console',
        '-nt',
        '-np',
        '-ng',
        '-t',
        '2',
      ],
      {
        cwd: this.directory,
        shell: false,
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    const output: Buffer[] = [];
    let bytes = 0;
    let oversized = false;
    const abort = () => child.kill('SIGKILL');
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
    bounded.addEventListener('abort', abort, { once: true });
    try {
      const result = new Promise<string>((resolve, reject) => {
        child.on('error', () => reject(new Error('PANABOT_VOICE_UNAVAILABLE')));
        child.stdout.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 64_000) {
            oversized = true;
            abort();
            return;
          }
          output.push(chunk);
        });
        child.stdin.on('error', () => {
          /* A closed process reports its result through close. */
        });
        child.once('close', (code) => {
          if (code || bounded.aborted || oversized || code === null) {
            reject(new Error('PANABOT_VOICE_STOPPED'));
            return;
          }
          const text = Buffer.concat(output).toString('utf8').trim();
          if (text.length > 32_000) reject(new Error('PANABOT_VOICE_AUDIO'));
          else resolve(text);
        });
      });
      if (bounded.aborted) abort();
      else child.stdin.end(audio);
      return await result;
    } finally {
      bounded.removeEventListener('abort', abort);
    }
  }
}
