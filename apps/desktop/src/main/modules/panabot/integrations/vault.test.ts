import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createVaultRedactor,
  hasProtectedStorage,
  IntegrationVault,
  type NativeCipher,
  readSelectedCredential,
  redactVaultText,
} from './vault';

const key = randomBytes(32);
function testCipher(backend = 'gnome_libsecret'): NativeCipher {
  return {
    decryptString: (encrypted) => {
      const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12));
      decipher.setAuthTag(encrypted.subarray(12, 28));
      return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString();
    },
    encryptString: (text) => {
      const iv = randomBytes(12);
      const encrypt = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([encrypt.update(text), encrypt.final()]);
      return Buffer.concat([iv, encrypt.getAuthTag(), body]);
    },
    getSelectedStorageBackend: () => backend,
    isEncryptionAvailable: () => true,
  };
}

describe('scope-local protected credential storage', () => {
  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'panabot-vault-'));
  });
  afterEach(() => rmSync(directory, { force: true, recursive: true }));

  it('accepts only OS-protected providers on Linux', () => {
    for (const backend of ['basic_text', 'unknown', ''])
      expect(hasProtectedStorage(testCipher(backend), 'linux')).toBe(false);
    for (const backend of ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'])
      expect(hasProtectedStorage(testCipher(backend), 'linux')).toBe(true);
    expect(
      hasProtectedStorage({ ...testCipher(), isEncryptionAvailable: () => false }, 'win32'),
    ).toBe(false);
    expect(hasProtectedStorage(testCipher(), 'darwin')).toBe(true);
  });

  it('survives a restart, exposes aliases only, and isolates other scopes', () => {
    const a = path.join(directory, 'a');
    const privateValue = 'fixture-private-literal';
    const vault = new IntegrationVault(a, testCipher());
    vault.put('work account', privateValue);
    vault.record(vault.authorization('github', 'work account'), 'Fixture');
    const reopened = new IntegrationVault(a, testCipher());
    expect(reopened.list()).toEqual({
      connections: [
        {
          account: 'Fixture',
          credential: 'work account',
          provider: 'github',
          verifiedAt: expect.any(Number),
        },
      ],
      credentials: ['work account'],
    });
    expect(JSON.stringify(reopened.list())).not.toContain(privateValue);
    const file = path.join(a, 'integrations-v1.enc');
    expect(readFileSync(file).includes(Buffer.from(privateValue))).toBe(false);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(new IntegrationVault(path.join(directory, 'b'), testCipher()).list()).toEqual({
      connections: [],
      credentials: [],
    });
    writeFileSync(file, 'corrupt');
    expect(() => reopened.list()).toThrow('PANABOT_VAULT_UNREADABLE');
    expect(() => reopened.put('next', 'private')).toThrow('PANABOT_VAULT_UNREADABLE');
    expect(readFileSync(file, 'utf8')).toBe('corrupt');
  });

  it('invalidates pending verification and completed connections when credentials change', () => {
    const vault = new IntegrationVault(directory, testCipher());
    vault.put('work', 'first-token');
    const inFlight = vault.authorization('github', 'work');
    vault.disconnect('github');
    expect(() => vault.record(inFlight, 'late')).toThrow('PANABOT_CONNECTION_CHANGED');
    vault.record(vault.authorization('github', 'work'), 'verified');
    const active = vault.authorization('github');
    vault.put('work', 'new-token');
    expect(() => vault.validate(active)).toThrow('PANABOT_CONNECTION_CHANGED');
    expect(vault.list().connections).toEqual([]);
    const rotated = vault.authorization('github', 'work');
    vault.remove('work');
    expect(() => vault.record(rotated, 'late')).toThrow('PANABOT_CREDENTIAL_NOT_FOUND');
    expect(vault.list().credentials).toEqual([]);
  });

  it('redacts every known literal in prompts, excerpts and results, without needing a keychain for untouched workspaces', () => {
    const unavailable = { ...testCipher(), isEncryptionAvailable: () => false };
    expect(redactVaultText(directory, 'normal prompt', unavailable)).toBe('normal prompt');
    const vault = new IntegrationVault(directory, testCipher());
    vault.put('little', 'a.b');
    vault.put('large', 'a.b-c$!');
    const redact = createVaultRedactor(directory, testCipher());
    expect(redact('input a.b-c$! buffered a.b feedback a.b-c$!')).toBe(
      'input ••• buffered ••• feedback •••',
    );
    expect(redact('entirely unrelated')).toBe('entirely unrelated');
    expect(() => createVaultRedactor(directory, unavailable)).toThrow(
      'PANABOT_KEYCHAIN_UNAVAILABLE',
    );
    writeFileSync(path.join(directory, 'integrations-v1.enc'), 'broken');
    expect(() => redactVaultText(directory, 'would leak', testCipher())).toThrow(
      'PANABOT_VAULT_UNREADABLE',
    );
  });

  it('imports exactly one bounded token from a locally selected regular file', () => {
    const file = path.join(directory, 'token');
    writeFileSync(file, 'fixture-only-token\n');
    expect(readSelectedCredential(file)).toBe('fixture-only-token');
    if (process.platform !== 'win32') {
      symlinkSync(file, path.join(directory, 'symlink'));
      expect(() => readSelectedCredential(path.join(directory, 'symlink'))).toThrow();
    }
    for (const invalid of ['', 'multiple\ntokens', 'entry\u0000token', 'x'.repeat(8193)]) {
      writeFileSync(file, invalid);
      expect(() => readSelectedCredential(file)).toThrow('PANABOT_CREDENTIAL_FILE');
    }
    expect(() => readSelectedCredential(directory)).toThrow();
  });
});
