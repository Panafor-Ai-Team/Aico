import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import type { ActiveConnector, PublicConnection } from '~common/panabot/integrations';

export interface NativeCipher {
  decryptString: (encrypted: Buffer) => string;
  encryptString: (plain: string) => Buffer;
  getSelectedStorageBackend?: () => string;
  isEncryptionAvailable: () => boolean;
}

export function hasProtectedStorage(cipher: NativeCipher, platform = process.platform) {
  return (
    cipher.isEncryptionAvailable() &&
    (platform !== 'linux' ||
      ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(
        cipher.getSelectedStorageBackend?.() ?? '',
      ))
  );
}

interface Secret {
  id: string;
  name: string;
  value: string;
}
interface State {
  connections: PublicConnection[];
  epochs: Partial<Record<ActiveConnector, number>>;
  secrets: Secret[];
  version: 1;
}

function validName(name: string) {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.trim().length > 80 ||
    /[\p{Cc}\p{Cf}]/u.test(name)
  ) {
    throw new Error('PANABOT_CREDENTIAL_NAME');
  }
  return name.trim();
}

export function readSelectedCredential(file: string): string {
  const fd = openSync(
    file,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || !info.size || info.size > 8192)
      throw new Error('PANABOT_CREDENTIAL_FILE');
    // Read only the selected bytes, even when another process appends to the file after the stat.
    const buffer = Buffer.alloc(info.size + 1);
    try {
      const length = readSync(fd, buffer, 0, buffer.length, 0);
      const credential = buffer.subarray(0, length).toString('utf8').trim();
      if (length !== info.size || !/^[\x21-\x7E]{1,8192}$/.test(credential))
        throw new Error('PANABOT_CREDENTIAL_FILE');
      return credential;
    } finally {
      buffer.fill(0);
    }
  } finally {
    closeSync(fd);
  }
}

export class IntegrationVault {
  private readonly file: string;
  constructor(
    private readonly directory: string,
    private readonly cipher: NativeCipher,
  ) {
    this.file = path.join(directory, 'integrations-v1.enc');
  }

  available(): boolean {
    return hasProtectedStorage(this.cipher);
  }

  modelRedactor(): (text: string) => string {
    try {
      if (!lstatSync(this.file).isFile()) throw new Error('PANABOT_VAULT_UNREADABLE');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return (text) => text;
      // eslint-disable-next-line preserve-caught-error -- Filesystem causes contain private scope paths.
      throw new Error('PANABOT_VAULT_UNREADABLE');
    }
    const literals = [...new Set(this.read().secrets.map((secret) => secret.value))].sort(
      (a, b) => b.length - a.length,
    );
    return (text) => {
      for (const literal of literals) text = text.replaceAll(literal, '•••');
      return text;
    };
  }

  private read(): State {
    if (!this.available()) throw new Error('PANABOT_KEYCHAIN_UNAVAILABLE');
    let encrypted: Buffer;
    try {
      encrypted = readFileSync(this.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { connections: [], epochs: {}, secrets: [], version: 1 };
      // eslint-disable-next-line preserve-caught-error -- Filesystem causes contain private scope paths.
      throw new Error('PANABOT_VAULT_UNREADABLE');
    }
    try {
      const data = JSON.parse(this.cipher.decryptString(encrypted)) as State;
      if (
        data.version !== 1 ||
        !Array.isArray(data.connections) ||
        !Array.isArray(data.secrets) ||
        !data.epochs
      )
        throw new Error('PANABOT_VAULT_UNREADABLE');
      if (
        !data.secrets.every(
          (secret) =>
            secret &&
            typeof secret.value === 'string' &&
            /^[\x21-\x7E]{1,8192}$/.test(secret.value) &&
            typeof secret.name === 'string' &&
            typeof secret.id === 'string',
        )
      )
        throw new Error('PANABOT_VAULT_UNREADABLE');
      return data;
    } catch {
      throw new Error('PANABOT_VAULT_UNREADABLE');
    }
  }

  private write(state: State) {
    if (!this.available()) throw new Error('PANABOT_KEYCHAIN_UNAVAILABLE');
    const encrypted = this.cipher.encryptString(JSON.stringify(state));
    mkdirSync(this.directory, { mode: 0o700, recursive: true });
    const temp = path.join(this.directory, `integrations-${randomUUID()}.tmp`);
    const fd = openSync(temp, 'wx', 0o600);
    try {
      try {
        writeFileSync(fd, encrypted);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temp, this.file);
    } finally {
      rmSync(temp, { force: true });
    }
  }

  list(): { connections: PublicConnection[]; credentials: string[] } {
    const { secrets, connections } = this.read();
    return { connections, credentials: secrets.map((s) => s.name).sort() };
  }

  put(name: string, value: string) {
    const alias = validName(name);
    if (!/^[\x21-\x7E]{1,8192}$/.test(value)) throw new Error('PANABOT_CREDENTIAL_FILE');
    const state = this.read();
    this.removeFrom(state, alias);
    state.secrets.push({ id: randomUUID(), name: alias, value });
    this.write(state);
  }

  private removeFrom(state: State, name: string) {
    state.secrets = state.secrets.filter((secret) => secret.name !== name);
    for (const connection of state.connections.filter((item) => item.credential === name)) {
      state.epochs[connection.provider] = (state.epochs[connection.provider] ?? 0) + 1;
    }
    state.connections = state.connections.filter((item) => item.credential !== name);
  }

  remove(name: string) {
    const state = this.read();
    this.removeFrom(state, validName(name));
    this.write(state);
  }

  readSecret(name: string) {
    const alias = validName(name);
    const secret = this.read().secrets.find((item) => item.name === alias);
    if (!secret) throw new Error('PANABOT_CREDENTIAL_NOT_FOUND');
    return secret;
  }

  disconnect(provider: ActiveConnector) {
    const state = this.read();
    state.connections = state.connections.filter((item) => item.provider !== provider);
    state.epochs[provider] = (state.epochs[provider] ?? 0) + 1;
    this.write(state);
  }

  /** Main-only captured values. Only the alias and public account description cross the IPC bridge. */
  authorization(provider: ActiveConnector, credential?: string) {
    const state = this.read();
    const alias =
      credential === undefined
        ? state.connections.find((item) => item.provider === provider)?.credential
        : validName(credential);
    const secret = state.secrets.find((item) => item.name === alias);
    if (!secret) throw new Error('PANABOT_CREDENTIAL_NOT_FOUND');
    return { epoch: state.epochs[provider] ?? 0, provider, secret };
  }

  validate(probe: ReturnType<IntegrationVault['authorization']>) {
    const current = this.authorization(probe.provider, probe.secret.name);
    if (current.epoch !== probe.epoch || current.secret.id !== probe.secret.id)
      throw new Error('PANABOT_CONNECTION_CHANGED');
  }

  record(probe: ReturnType<IntegrationVault['authorization']>, account: string): PublicConnection {
    this.validate(probe);
    const state = this.read();
    const connection = {
      account,
      credential: probe.secret.name,
      provider: probe.provider,
      verifiedAt: Date.now(),
    };
    state.epochs[probe.provider] = probe.epoch + 1;
    state.connections = [
      ...state.connections.filter((item) => item.provider !== probe.provider),
      connection,
    ];
    this.write(state);
    return connection;
  }
}

export function createVaultRedactor(
  directory: string,
  cipher: NativeCipher,
): (text: string) => string {
  return new IntegrationVault(directory, cipher).modelRedactor();
}

export function redactVaultText(directory: string, text: string, cipher: NativeCipher): string {
  return createVaultRedactor(directory, cipher)(text);
}
