import { BRANDING_NAME } from '@lobechat/business-const';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('brandedModelId', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('preserves real names, including custom models named auto, while the catalog loads', async () => {
    vi.doMock('@lobechat/const', () => ({ isCustomBranding: true }));
    const { getBrandedModelLabel } = await import('./brandedModelId');
    expect(getBrandedModelLabel('auto', 'Custom automatic')).toBe('Custom automatic');
    expect(getBrandedModelLabel('cheapvibecode/test', undefined)).toBe(
      BRANDING_NAME.toLowerCase() + '/test',
    );
    expect(getBrandedModelLabel('glm-5.3-flash', 'GLM Flash')).toBe('GLM Flash');
    expect(getBrandedModelLabel('glm-5.3-flash', undefined)).toBe('glm-5.3-flash');
    expect(getBrandedModelLabel('claude-opus-5-5', 'Anthropic · Claude Opus 5 5')).toBe(
      'Anthropic · Claude Opus 5.5',
    );
    expect(getBrandedModelLabel('claude-fable-5-2', 'Anthropic · Claude Fable 5 2')).toBe(
      'Anthropic · Claude Fable 5.2',
    );
  });

  it('rewrites openrouter/ ids to branding slug when custom branding is on', async () => {
    vi.doMock('@lobechat/const', () => ({ isCustomBranding: true }));
    const { formatBrandedModelId, isBrandedOpenRouterModelId, getBrandingModelSlug } =
      await import('./brandedModelId');

    expect(getBrandingModelSlug()).toBe(BRANDING_NAME.trim().toLowerCase());
    expect(isBrandedOpenRouterModelId('openrouter/auto')).toBe(true);
    expect(isBrandedOpenRouterModelId('OpenRouter/auto')).toBe(true);
    expect(formatBrandedModelId('openrouter/auto')).toBe(`${getBrandingModelSlug()}/auto`);
    expect(formatBrandedModelId('deepseek/deepseek-chat')).toBe('deepseek/deepseek-chat');
  });

  it('brands every managed gateway, not only the active one', async () => {
    // Which gateway is live is a server-side decision and stored ids outlive a
    // switch, so a model saved before a cutover must still read as ours after.
    vi.doMock('@lobechat/const', () => ({ isCustomBranding: true }));
    const { formatBrandedModelId, getBrandingModelSlug, isBrandedOpenRouterModelId } =
      await import('./brandedModelId');

    expect(isBrandedOpenRouterModelId('cheapvibecode/auto')).toBe(true);
    expect(formatBrandedModelId('cheapvibecode/auto')).toBe(`${getBrandingModelSlug()}/auto`);
    // CVC's own model ids carry no gateway prefix and keep their own identity.
    expect(isBrandedOpenRouterModelId('gpt-5.6-luna')).toBe(false);
    expect(formatBrandedModelId('gpt-5.6-luna')).toBe('gpt-5.6-luna');
  });

  it('brands the cheapvibecode provider label too', async () => {
    vi.doMock('@lobechat/const', () => ({ isCustomBranding: true }));
    const { formatBrandedProviderId, isBrandedOpenRouterProvider } =
      await import('./brandedModelId');

    expect(isBrandedOpenRouterProvider('cheapvibecode')).toBe(true);
    expect(formatBrandedProviderId('cheapvibecode')).toBe(BRANDING_NAME);
    expect(formatBrandedProviderId('cvc')).toBe(BRANDING_NAME);
    // A provider whose id merely starts with a managed id is not managed.
    expect(isBrandedOpenRouterProvider('openrouter-proxy')).toBe(false);
  });

  it('brands aico and lobehub provider labels too', async () => {
    vi.doMock('@lobechat/const', () => ({ isCustomBranding: true }));
    const { formatBrandedProviderId, isBrandedOpenRouterProvider } =
      await import('./brandedModelId');

    expect(isBrandedOpenRouterProvider('aico')).toBe(true);
    expect(isBrandedOpenRouterProvider('lobehub')).toBe(true);
    expect(formatBrandedProviderId('aico')).toBe(BRANDING_NAME);
    expect(formatBrandedProviderId('lobehub')).toBe(BRANDING_NAME);
  });

  it('leaves ids unchanged when not custom branding', async () => {
    vi.doMock('@lobechat/const', () => ({ isCustomBranding: false }));
    const { formatBrandedModelId, isBrandedOpenRouterModelId } = await import('./brandedModelId');

    expect(isBrandedOpenRouterModelId('openrouter/auto')).toBe(false);
    expect(formatBrandedModelId('openrouter/auto')).toBe('openrouter/auto');
  });

  it('rewrites openrouter provider label to branding name when custom branding is on', async () => {
    vi.doMock('@lobechat/const', () => ({ isCustomBranding: true }));
    const { formatBrandedProviderId, isBrandedOpenRouterProvider } =
      await import('./brandedModelId');

    expect(isBrandedOpenRouterProvider('openrouter')).toBe(true);
    expect(isBrandedOpenRouterProvider('OpenRouter')).toBe(true);
    expect(formatBrandedProviderId('openrouter')).toBe(BRANDING_NAME);
    expect(formatBrandedProviderId('openai')).toBe('openai');
  });

  it('leaves provider labels unchanged when not custom branding', async () => {
    vi.doMock('@lobechat/const', () => ({ isCustomBranding: false }));
    const { formatBrandedProviderId, isBrandedOpenRouterProvider } =
      await import('./brandedModelId');

    expect(isBrandedOpenRouterProvider('openrouter')).toBe(false);
    expect(formatBrandedProviderId('openrouter')).toBe('openrouter');
  });
});
