import { afterEach, describe, expect, it, vi } from 'vitest';

describe('branding env configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('defaults to PanaChat when no env vars are set', async () => {
    const {
      BRANDING_INSTALL_NAME,
      BRANDING_NAME,
      BRANDING_NAME_FA,
      BRANDING_EMOJI,
      ORG_NAME,
      BRANDING_CLOUD_NAME,
      BRANDING_CLOUD_NAME_FA,
      BRANDING_LOGO_URL,
      getLocalizedBrandingName,
      getLocalizedBrandingInboxName,
      getLocalizedBrandingShortName,
    } = await import('./branding');

    expect(BRANDING_INSTALL_NAME).toBe('Panachat');
    expect(BRANDING_NAME).toBe('PanaChat');
    expect(BRANDING_NAME_FA).toBe('پاناچت');
    expect(BRANDING_EMOJI).toBe('🐦‍🔥');
    expect(ORG_NAME).toBe('PanaChat');
    expect(BRANDING_CLOUD_NAME).toBe('PanaChat Cloud');
    expect(BRANDING_CLOUD_NAME_FA).toBe('ابر پاناچت');
    expect(BRANDING_LOGO_URL).toBe('/app-icons/icon-192x192.png');
    expect(getLocalizedBrandingName('fa-IR')).toBe('پاناچت');
    expect(getLocalizedBrandingName('en-US')).toBe('PanaChat');
    expect(getLocalizedBrandingShortName('en-US')).toBe('Pana');
    expect(getLocalizedBrandingShortName('fa-IR')).toBe('پانا');
    expect(getLocalizedBrandingInboxName('fa-IR')).toBe('دستیار هوشمند پانا');
    expect(getLocalizedBrandingInboxName('en-US')).toBe('Pana AI');
  });

  it('uses the current spelling for older PanaChat deployments', async () => {
    vi.stubEnv('NEXT_PUBLIC_BRANDING_NAME', 'Panachat');
    const { getLocalizedBrandingName } = await import('./branding');

    expect(getLocalizedBrandingName('en-US')).toBe('PanaChat');
    expect(getLocalizedBrandingName('fa-IR')).toBe('پاناچت');
  });

  it('reads NEXT_PUBLIC_BRANDING_NAME for client-exposed overrides', async () => {
    vi.stubEnv('NEXT_PUBLIC_BRANDING_NAME', 'Custom App');
    vi.stubEnv('NEXT_PUBLIC_ORG_NAME', 'Custom Org');
    vi.stubEnv('NEXT_PUBLIC_BRANDING_CLOUD_NAME', 'Custom Cloud');
    vi.stubEnv('NEXT_PUBLIC_BRANDING_NAME_FA', 'اپ سفارشی');

    const {
      BRANDING_INSTALL_NAME,
      BRANDING_NAME,
      ORG_NAME,
      BRANDING_CLOUD_NAME,
      BRANDING_NAME_FA,
      getLocalizedBrandingInboxName,
      getLocalizedBrandingShortName,
    } = await import('./branding');

    expect(getLocalizedBrandingShortName('en-US')).toBe('Custom App');
    expect(BRANDING_INSTALL_NAME).toBe('Custom App');
    expect(BRANDING_NAME).toBe('Custom App');
    expect(ORG_NAME).toBe('Custom Org');
    expect(BRANDING_CLOUD_NAME).toBe('Custom Cloud');
    expect(BRANDING_NAME_FA).toBe('اپ سفارشی');
    expect(getLocalizedBrandingInboxName('fa')).toBe('دستیار هوشمند اپ سفارشی');
  });

  it('leaves Reply-To unset by default for self-hosted deployments', async () => {
    const { BRANDING_EMAIL } = await import('./branding');

    expect(BRANDING_EMAIL.replyTo).toBeUndefined();
  });
});
