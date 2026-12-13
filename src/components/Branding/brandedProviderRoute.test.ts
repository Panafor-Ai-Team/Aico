import { describe, expect, it, vi } from 'vitest';

vi.mock('@/const/version', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isCustomBranding: true,
}));
vi.mock('@lobechat/business-const', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  BRANDING_NAME: 'Panachat',
  BRANDING_PROVIDER: 'openrouter',
}));

const load = () => import('./brandedProviderRoute');

describe('branded provider URL segment', () => {
  it('shows the product slug instead of the storage id', async () => {
    const { toProviderRouteSegment } = await load();
    // `openrouter` is a storage detail — it is the id inside every saved agent
    // config — and says the wrong thing to a user whose traffic goes elsewhere.
    expect(toProviderRouteSegment('openrouter')).toBe('panachat');
  });

  it("leaves every other provider's URL alone", async () => {
    const { toProviderRouteSegment } = await load();
    expect(toProviderRouteSegment('openai')).toBe('openai');
    expect(toProviderRouteSegment('anthropic')).toBe('anthropic');
  });

  it('still resolves links minted before the pretty URL existed', async () => {
    const { fromProviderRouteSegment } = await load();
    for (const segment of ['panachat', 'Panachat', ' aico ', 'openrouter']) {
      expect(fromProviderRouteSegment(segment)).toBe('cheapvibecode');
    }
  });

  it('does not claim an unrelated provider is the branded slot', async () => {
    const { fromProviderRouteSegment, isBrandedProviderRouteSegment } = await load();
    expect(fromProviderRouteSegment('openai')).toBe('openai');
    expect(isBrandedProviderRouteSegment('openai')).toBe(false);
    expect(isBrandedProviderRouteSegment(null)).toBe(false);
  });
});

describe('branded provider URL segment when BRANDING_PROVIDER is unset', () => {
  // Production leaves BRANDING_PROVIDER unset, so it falls back to `official`.
  it('still hides the gateway name and resolves the slug to the stored slot', async () => {
    vi.resetModules();
    vi.doMock('@lobechat/business-const', async (importOriginal) => ({
      ...(await importOriginal<Record<string, unknown>>()),
      BRANDING_NAME: 'Panachat',
      BRANDING_PROVIDER: 'official',
    }));
    const { fromProviderRouteSegment, isBrandedProviderRouteSegment, toProviderRouteSegment } =
      await import('./brandedProviderRoute');

    expect(toProviderRouteSegment('openrouter')).toBe('panachat');
    expect(toProviderRouteSegment('cheapvibecode')).toBe('panachat');
    expect(fromProviderRouteSegment('panachat')).toBe('cheapvibecode');
    expect(isBrandedProviderRouteSegment('panachat')).toBe(true);
    expect(isBrandedProviderRouteSegment('openrouter')).toBe(true);
    vi.doUnmock('@lobechat/business-const');
  });
});
