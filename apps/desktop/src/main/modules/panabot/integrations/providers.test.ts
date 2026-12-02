import { describe, expect, it, vi } from 'vitest';

import { IntegrationProviders } from './providers';

const direct = [
  {
    provider: 'github',
    host: 'api.github.com',
    token: 'gh-fixture-token',
    auth: 'Bearer gh-fixture-token',
    account: { login: 'reader' },
    list: [{ full_name: 'reader/documents' }],
    expected: 'reader/documents',
    accountPath: '/user',
    listPath: '/user/repos',
  },
  {
    provider: 'slack',
    host: 'slack.com',
    token: 'slack-fixture-token',
    auth: 'Bearer slack-fixture-token',
    account: { ok: true, team: 'reader' },
    list: { channels: [{ name: 'documents' }], ok: true },
    expected: 'documents',
    accountPath: '/api/auth.test',
    listPath: '/api/conversations.list',
  },
  {
    provider: 'discord',
    host: 'discord.com',
    token: 'discord-fixture-token',
    auth: 'Bot discord-fixture-token',
    account: { username: 'reader' },
    list: [{ name: 'documents' }],
    expected: 'documents',
    accountPath: '/api/v10/users/@me',
    listPath: '/api/v10/users/@me/guilds',
  },
  {
    provider: 'telegram',
    host: 'api.telegram.org',
    token: '123456:fixture-token',
    auth: null,
    account: { ok: true, result: { username: 'reader' } },
    list: { ok: true, result: [{ command: 'documents' }] },
    expected: 'documents',
    accountPath: '/bot123456:fixture-token/getMe',
    listPath: '/bot123456:fixture-token/getMyCommands',
  },
] as const;

describe('bounded native account adapters', () => {
  it.each(direct)('verifies and reads only the declared $provider endpoints', async (fixture) => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(fixture.account));
    const service = new IntegrationProviders(fetcher);
    expect(await service.probe(fixture.provider, fixture.token, '/tmp', 'account')).toEqual([
      'reader',
    ]);
    fetcher.mockResolvedValueOnce(Response.json(fixture.list));
    expect(await service.probe(fixture.provider, fixture.token, '/tmp', 'list')).toEqual([
      fixture.expected,
    ]);
    for (const [i, [target, options]] of fetcher.mock.calls.entries()) {
      const url = new URL(String(target));
      expect(url.protocol).toBe('https:');
      expect(url.host).toBe(fixture.host);
      expect(url.pathname).toBe(i === 0 ? fixture.accountPath : fixture.listPath);
      expect(new Headers(options?.headers).get('authorization')).toBe(fixture.auth);
      expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' });
    }
  });

  it.each([
    ['bitwarden', 'Bitwarden'],
    ['onepassword', '1Password'],
    ['protonpass', 'Proton Pass'],
  ] as const)('uses fixed names-only local %s actions', async (provider, title) => {
    const fetcher = vi.fn<typeof fetch>();
    const local = vi.fn(async () => ['Work', 'Personal']);
    const service = new IntegrationProviders(fetcher, local);
    expect(await service.probe(provider, 'fixture-test', '/some-workspace', 'account')).toEqual([
      title,
    ]);
    expect(await service.probe(provider, 'fixture-test', '/some-workspace', 'list')).toEqual([
      'Work',
      'Personal',
    ]);
    expect(local).toHaveBeenCalledWith(provider, 'fixture-test', '/some-workspace', undefined);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not trust reflected values or remote error details and bounds response size', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const service = new IntegrationProviders(fetcher);
    fetcher.mockResolvedValueOnce(
      Response.json([{ full_name: 'fixture-token' }, { full_name: 'normal' }]),
    );
    expect(await service.probe('github', 'fixture-token', '/tmp', 'list')).toEqual(['normal']);
    fetcher.mockRejectedValueOnce(new Error('fixture-token'));
    await expect(service.probe('github', 'fixture-token', '/tmp', 'account')).rejects.toThrow(
      /^PANABOT_PROVIDER_OFFLINE$/,
    );
    fetcher.mockResolvedValueOnce(new Response('fixture-token', { status: 403 }));
    await expect(service.probe('github', 'fixture-token', '/tmp', 'account')).rejects.toThrow(
      /^PANABOT_PROVIDER_AUTH$/,
    );
    fetcher.mockResolvedValueOnce(new Response('x'.repeat(524_289)));
    await expect(service.probe('github', 'fixture-token', '/tmp', 'account')).rejects.toThrow(
      /^PANABOT_PROVIDER_RESPONSE$/,
    );
    await expect(service.probe('telegram', '../not-a-token', '/tmp', 'account')).rejects.toThrow(
      /^PANABOT_PROVIDER_AUTH$/,
    );
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
});
