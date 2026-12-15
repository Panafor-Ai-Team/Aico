// @vitest-environment node
import { OFFICIAL_MCP_SERVERS } from '@lobechat/const';
import { McpConnectionType } from '@lobechat/types';
import { MarketAPIError } from '@lobehub/market-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DiscoverService } from './index';

const plugins = vi.hoisted(() => ({
  getCategories: vi.fn(),
  getPluginDetail: vi.fn(),
  getPluginList: vi.fn(),
  getPluginManifest: vi.fn(),
}));
vi.mock('@/server/services/market', () => ({
  MarketService: class {
    market = { plugins };
  },
}));
vi.mock('@/libs/trusted-client', () => ({ isTrustedClientEnabled: () => false }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('Public MCP discovery', () => {
  it('keeps the self-hosted catalog, detail and installation on the same vendor URL without a marketplace login', async () => {
    vi.stubEnv('MARKET_BASE_URL', '');
    plugins.getPluginList.mockRejectedValue(new MarketAPIError(401, 'Unauthorized'));
    plugins.getPluginDetail.mockRejectedValue(new MarketAPIError(404, 'Not Found'));
    plugins.getPluginManifest.mockRejectedValue(new MarketAPIError(404, 'Not Found'));
    const service = new DiscoverService();
    const available = OFFICIAL_MCP_SERVERS;
    const page = await service.getMcpList({ pageSize: available.length, locale: 'fa-IR' });
    expect(page.totalCount).toBe(available.length);
    expect(new Set(page.items.map((i) => i.identifier))).toEqual(
      new Set(available.map((i) => i.identifier)),
    );
    for (const { auth, identifier, url } of available) {
      const detail = await service.getMcpDetail({ identifier });
      const manifest = await service.getMcpManifest({ identifier });
      expect(await service.getMcpDetail({ identifier, version: 'old' })).toEqual(detail);
      expect(await service.getMcpManifest({ identifier, version: 'old' })).toEqual(manifest);
      expect(detail.haveCloudEndpoint).toBe(false);
      expect(detail.deploymentOptions).toEqual(manifest.deploymentOptions);
      expect(manifest.deploymentOptions?.[0].connection).toMatchObject({
        auth: { type: auth === 'oauth' ? 'oauth2' : 'none' },
        type: 'http',
        url,
      });
    }
    expect(plugins.getPluginManifest).not.toHaveBeenCalled();
  });

  it('keeps vendor OAuth separate from marketplace auth even with a cached token', async () => {
    vi.stubEnv('MARKET_BASE_URL', '');
    const service = new DiscoverService({ accessToken: 'test' });
    const page = await service.getMcpList({ pageSize: OFFICIAL_MCP_SERVERS.length });
    expect(page.items.some((item) => item.identifier === 'context7')).toBe(true);
    for (const id of ['affinity', 'floot']) {
      expect(OFFICIAL_MCP_SERVERS.find((item) => item.identifier === id)?.auth).toBe('oauth');
      expect(page.items.some((item) => item.identifier === id)).toBe(true);
      expect(
        (await service.getMcpManifest({ identifier: id })).deploymentOptions?.[0].connection,
      ).toMatchObject({
        auth: { type: 'oauth2' },
      });
    }
    expect(plugins.getPluginList).not.toHaveBeenCalled();
  });

  it('paginates, searches, and counts the same public servers', async () => {
    vi.stubEnv('MARKET_BASE_URL', '');
    const service = new DiscoverService();
    const [category] = await service.getMcpCategories({ q: 'CLOUDFLARE-DOCS' });
    expect(category).toEqual({ category: 'developer', count: 1 });
    const match = await service.getMcpList({ q: 'cloudflare-docs', category: category.category });
    expect(match.items.map((i) => i.identifier)).toEqual(['cloudflare-docs']);
    const categories = await service.getMcpCategories();
    expect(categories.reduce((sum, item) => sum + item.count, 0)).toBe(OFFICIAL_MCP_SERVERS.length);
    const ids = new Set<string>();
    for (const { category, count } of categories) {
      const filtered = await service.getMcpList({ category, pageSize: count });
      expect(filtered.items).toHaveLength(count);
      for (const item of filtered.items) ids.add(item.identifier);
    }
    expect(ids.size).toBe(OFFICIAL_MCP_SERVERS.length);
    const first = await service.getMcpList({ pageSize: 1 });
    const second = await service.getMcpList({ pageSize: 1, page: 2 });
    expect(second.items).toHaveLength(1);
    expect(second.items[0].identifier).not.toBe(first.items[0].identifier);
    expect((await service.getMcpList({ connectionType: McpConnectionType.stdio })).totalCount).toBe(
      0,
    );
  });

  it('keeps explicitly configured catalogs authoritative, including errors', async () => {
    vi.stubEnv('MARKET_BASE_URL', 'https://market.example.org');
    const service = new DiscoverService();
    const error = new MarketAPIError(401, 'Unauthorized');
    plugins.getPluginList.mockRejectedValue(error);
    await expect(service.getMcpList()).rejects.toBe(error);
    plugins.getPluginManifest.mockResolvedValue({ name: 'Custom' });
    expect(await service.getMcpManifest({ identifier: 'context7' })).toEqual({ name: 'Custom' });
  });

  it('still shows an accessible MCP when the optional related list is denied', async () => {
    vi.stubEnv('MARKET_BASE_URL', 'https://market.example.org');
    const service = new DiscoverService();
    plugins.getPluginDetail.mockResolvedValue({ identifier: 'remote', category: 'tools' });
    plugins.getPluginList.mockRejectedValue(new MarketAPIError(401, 'Unauthorized'));
    await expect(service.getMcpDetail({ identifier: 'remote' })).resolves.toMatchObject({
      identifier: 'remote',
      related: [],
    });
  });
});
