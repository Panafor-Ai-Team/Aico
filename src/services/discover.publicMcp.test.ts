import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

import { discoverService } from './discover';

const market = vi.hoisted(() => ({
  getAssistantList: { query: vi.fn().mockResolvedValue({ items: [] }) },
  getMcpList: { query: vi.fn().mockResolvedValue({ items: [] }) },
  getMcpManifest: { query: vi.fn() },
  reportMcpEvent: { mutate: vi.fn().mockResolvedValue({}) },
  reportMcpInstallResult: { mutate: vi.fn().mockResolvedValue({}) },
  reportCall: { mutate: vi.fn().mockResolvedValue({}) },
}));
vi.mock('@/libs/trpc/client', () => ({ lambdaClient: { market } }));
vi.mock('@/store/global/helpers', () => ({ globalHelpers: { getCurrentLanguage: () => 'fa-IR' } }));
vi.mock('@/store/user', () => ({ useUserStore: { getState: () => ({}) } }));
vi.mock('@/store/user/selectors', () => ({
  userGeneralSettingsSelectors: { telemetry: () => true },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('reads the public assistant index without a community token', async () => {
  const inject = vi.spyOn(discoverService, 'safeInjectMPToken').mockResolvedValue(undefined);
  await discoverService.getAssistantList({ source: 'legacy' });
  expect(market.getAssistantList.query).toHaveBeenCalledOnce();
  expect(inject).not.toHaveBeenCalled();
});

describe('MCP on a self-hosted deployment', () => {
  it('exposes the same manifest type for catalog details and installation', async () => {
    const manifest = {
      deploymentOptions: [{ connection: { type: 'http' } }],
      identifier: 'example',
    };
    market.getMcpManifest.query.mockResolvedValue(manifest);

    const details = await discoverService.getMcpManifest({ identifier: 'example' });
    const install = await discoverService.getMCPPluginManifest('example', { install: true });

    expectTypeOf(install).toEqualTypeOf(details);
    expect(install).toEqual(details);
    expect(market.getMcpManifest.query).toHaveBeenLastCalledWith({
      identifier: 'example',
      install: true,
      locale: 'fa-IR',
    });
  });

  it('lists and connects without registering a marketplace client even with telemetry enabled', async () => {
    vi.stubGlobal('__SERVER_CONFIG__', undefined);
    vi.stubEnv('NEXT_PUBLIC_MARKET_BASE_URL', '');
    const inject = vi.spyOn(discoverService, 'safeInjectMPToken').mockResolvedValue(undefined);
    await discoverService.getMcpList();
    await discoverService.getMCPPluginList({});
    await discoverService.reportMcpEvent({ event: 'click', identifier: 'context7' });
    await discoverService.reportMcpInstallResult({
      success: true,
      identifier: 'context7',
    } as never);
    await discoverService.reportPluginCall({ identifier: 'context7' } as never);
    expect(market.getMcpList.query).toHaveBeenCalledTimes(2);
    expect(inject).not.toHaveBeenCalled();
    expect(market.reportMcpEvent.mutate).not.toHaveBeenCalled();
    expect(market.reportMcpInstallResult.mutate).not.toHaveBeenCalled();
    expect(market.reportCall.mutate).not.toHaveBeenCalled();
  });
  it('still initializes a configured external catalog', async () => {
    vi.stubGlobal('__SERVER_CONFIG__', {
      clientEnv: { marketBaseUrl: 'https://market.example.com' },
    });
    const inject = vi.spyOn(discoverService, 'safeInjectMPToken').mockResolvedValue(undefined);
    await discoverService.getMcpList();
    expect(inject).toHaveBeenCalledOnce();
  });
});
