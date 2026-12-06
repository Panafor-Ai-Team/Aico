import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

import type { ActiveConnector } from '~common/panabot/integrations';

import { panabotNativeConnectors } from './connectors';

const exec = promisify(execFile);
const MAX_BYTES = 512 * 1024;
type LocalProvider = 'bitwarden' | 'onepassword' | 'protonpass';
type Fetch = typeof fetch;
type Json = Record<string, unknown>;

export function object(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

export function label(value: unknown, secret: string): string {
  if (typeof value !== 'string' || value.includes(secret)) return '';
  return value
    .replaceAll(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, 180);
}

function names(values: unknown, field: string, secret: string): string[] {
  if (!Array.isArray(values)) throw new Error('PANABOT_PROVIDER_RESPONSE');
  return values
    .slice(0, 50)
    .map((item) => label(object(item)[field], secret))
    .filter(Boolean);
}

export async function providerJson(fetcher: Fetch, url: string, options: RequestInit = {}) {
  let response: Response;
  try {
    const timeout = AbortSignal.timeout(12_000);
    response = await fetcher(url, {
      ...options,
      credentials: 'omit',
      redirect: 'error',
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
  } catch {
    throw new Error('PANABOT_PROVIDER_OFFLINE');
  }
  try {
    if (response.status === 401 || response.status === 403)
      throw new Error('PANABOT_PROVIDER_AUTH');
    if (response.status === 429) throw new Error('PANABOT_PROVIDER_LIMIT');
    if ([400, 404, 409, 422].includes(response.status))
      throw new Error(
        response.status === 409 ? 'PANABOT_PROVIDER_CONFLICT' : 'PANABOT_PROVIDER_REJECTED',
      );
    if (!response.ok || !response.body) throw new Error('PANABOT_PROVIDER_RESPONSE');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) {
          await reader.cancel();
          throw new Error('PANABOT_PROVIDER_RESPONSE');
        }
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch {
      throw new Error('PANABOT_PROVIDER_RESPONSE');
    }
  } finally {
    if (response.body && !response.body.locked) await response.body.cancel().catch(() => undefined);
  }
}

const localAdapters = {
  bitwarden: { args: ['list', 'folders'], env: 'BW_SESSION', program: 'bw' },
  onepassword: {
    args: ['vault', 'list', '--format', 'json'],
    env: 'OP_SERVICE_ACCOUNT_TOKEN',
    program: 'op',
  },
  protonpass: {
    args: ['vault', 'list', '--output', 'json'],
    env: 'PROTON_PASS_PERSONAL_ACCESS_TOKEN',
    program: 'pass-cli',
  },
} as const;

function installedProgram(program: string) {
  const candidates =
    process.platform === 'win32'
      ? [program + '.exe', program + '.cmd', program + '.bat']
      : [program];
  const dirs = (process.env.PATH ?? '')
    .split(path.delimiter)
    .map((entry) => entry.trim().replaceAll(/^"|"$/gu, ''));
  if (process.platform === 'darwin') dirs.push('/opt/homebrew/bin', '/usr/local/bin');
  for (const directory of dirs) {
    if (!path.isAbsolute(directory)) continue;
    for (const name of candidates) {
      const candidate = path.join(directory, name);
      try {
        accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
        /* Try the next candidate or search directory. */
      }
    }
  }
  throw new Error('PANABOT_PROVIDER_INSTALL');
}

async function readNative(
  provider: LocalProvider,
  credential: string,
  cwd: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const adapter = localAdapters[provider];
  const executable = installedProgram(adapter.program);
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    'HOME',
    'PATH',
    'APPDATA',
    'LOCALAPPDATA',
    'USERPROFILE',
    'SystemRoot',
    'TMPDIR',
    'TEMP',
    'XDG_CONFIG_HOME',
    'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  env[adapter.env] = credential;
  env.PROTON_PASS_NO_UPDATE_CHECK = '1';
  env.PROTON_PASS_DISABLE_TELEMETRY = '1';
  try {
    const { stdout } = await exec(executable, [...adapter.args], {
      cwd,
      encoding: 'utf8',
      env,
      maxBuffer: MAX_BYTES,
      shell: false,
      signal,
      timeout: 12_000,
      windowsHide: true,
    });
    const result: unknown = JSON.parse(stdout);
    if (provider !== 'protonpass') return names(result, 'name', credential);
    const values = Array.isArray(result)
      ? result
      : Object.values(object(result)).find(Array.isArray);
    if (!Array.isArray(values)) throw new Error('PANABOT_PROVIDER_RESPONSE');
    return values
      .slice(0, 50)
      .map((item) => label(object(item).name ?? object(item).title, credential))
      .filter(Boolean);
  } catch {
    throw new Error('PANABOT_PROVIDER_AUTH');
  }
}

/** Only the operations enumerated here can reach a service. No caller supplies a URL, command, or tool name. */
export class IntegrationProviders {
  constructor(
    private readonly fetcher: Fetch = fetch,
    private readonly native: typeof readNative = readNative,
  ) {}

  async probe(
    provider: ActiveConnector,
    credential: string,
    cwd: string,
    operation: 'account' | 'list',
    signal?: AbortSignal,
  ) {
    const account = operation === 'account';
    const headers: Record<string, string> = { Authorization: `Bearer ${credential}` };
    const required = (value: unknown) => {
      const text = label(value, credential);
      if (!text) throw new Error('PANABOT_PROVIDER_RESPONSE');
      return [text];
    };
    switch (provider) {
      case 'github': {
        headers.Accept = 'application/vnd.github+json';
        headers['User-Agent'] = 'PanaChat-Desktop';
        const data = await providerJson(
          this.fetcher,
          account
            ? 'https://api.github.com/user'
            : 'https://api.github.com/user/repos?sort=updated&per_page=30',
          { headers, signal },
        );
        return account ? required(object(data).login) : names(data, 'full_name', credential);
      }
      case 'slack': {
        const data = object(
          await providerJson(
            this.fetcher,
            account
              ? 'https://slack.com/api/auth.test'
              : 'https://slack.com/api/conversations.list?types=public_channel&exclude_archived=true&limit=30',
            { headers, method: account ? 'POST' : 'GET', signal },
          ),
        );
        if (data.ok !== true) throw new Error('PANABOT_PROVIDER_AUTH');
        return account
          ? required(data.team ?? data.user)
          : names(data.channels, 'name', credential);
      }
      case 'discord': {
        headers.Authorization = `Bot ${credential}`;
        const data = await providerJson(
          this.fetcher,
          account
            ? 'https://discord.com/api/v10/users/@me'
            : 'https://discord.com/api/v10/users/@me/guilds?limit=30',
          { headers, signal },
        );
        return account ? required(object(data).username) : names(data, 'name', credential);
      }
      case 'telegram': {
        if (!/^\d{5,20}:[\w-]+$/.test(credential)) throw new Error('PANABOT_PROVIDER_AUTH');
        const data = object(
          await providerJson(
            this.fetcher,
            `https://api.telegram.org/bot${credential}/${account ? 'getMe' : 'getMyCommands'}`,
            { signal },
          ),
        );
        if (data.ok !== true) throw new Error('PANABOT_PROVIDER_AUTH');
        return account
          ? required(object(data.result).username)
          : names(data.result, 'command', credential);
      }
      case 'bitwarden':
      case 'onepassword':
      case 'protonpass': {
        const items = await this.native(provider, credential, cwd, signal);
        return account ? [panabotNativeConnectors[provider]] : items;
      }
    }
  }
}
