import type * as BusinessConst from '@lobechat/business-const';
import {
  BRANDING_EMAIL,
  BRANDING_EMOJI,
  BRANDING_NAME,
  BRANDING_NAME_FA,
  SOCIAL_URL,
} from '@lobechat/business-const';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  getChangeEmailVerificationTemplate,
  getMagicLinkEmailTemplate,
  getResetPasswordEmailTemplate,
  getVerificationEmailTemplate,
  getVerificationOTPEmailTemplate,
  getWorkspaceInviteEmailTemplate,
  getWorkspaceMemberRemovedEmailTemplate,
} from './index';

const templates = [
  getChangeEmailVerificationTemplate({
    expiresInSeconds: 3600,
    url: 'https://example.com/change-email',
  }),
  getMagicLinkEmailTemplate({
    expiresInSeconds: 600,
    url: 'https://example.com/sign-in',
  }),
  getResetPasswordEmailTemplate({ url: 'https://example.com/reset-password' }),
  getVerificationEmailTemplate({
    expiresInSeconds: 3600,
    url: 'https://example.com/verify-email',
  }),
  getVerificationOTPEmailTemplate({ expiresInSeconds: 600, otp: '123456' }),
  getWorkspaceInviteEmailTemplate({
    expiresInDays: 7,
    role: 'member',
    url: 'https://example.com/invite',
    workspaceName: 'Example Workspace',
  }),
  getWorkspaceMemberRemovedEmailTemplate({
    reason: 'removed_by_owner',
    workspaceName: 'Example Workspace',
  }),
];

describe('email templates', () => {
  it.each(templates)('uses Persian Panachat branding instead of LobeHub', (template) => {
    expect(template.html).toContain('lang="fa"');
    expect(template.html).toContain('dir="rtl"');
    expect(template.html).toContain(BRANDING_EMOJI);
    expect(template.html).toContain(BRANDING_NAME_FA);
    expect(template.html).toContain(BRANDING_NAME);
    expect(template.html).not.toContain('LobeHub');
    expect(template.html).not.toContain('🤯');
    expect(template.subject).toContain(BRANDING_NAME_FA);
    expect(template.subject).not.toContain('LobeHub');
  });

  it.each(templates)('includes support links only when branding provides them', (template) => {
    const supportEmail = BRANDING_EMAIL.support?.trim();
    const discordUrl = SOCIAL_URL.discord?.trim();

    if (supportEmail) {
      expect(template.html).toContain(`mailto:${supportEmail}`);
      expect(template.text).toContain(supportEmail);
    } else {
      expect(template.html).not.toContain('mailto:');
    }

    if (discordUrl) {
      expect(template.html).toContain(discordUrl);
      expect(template.text).toContain(discordUrl);
    }

    expect(template.html).not.toContain('undefined');
    expect(template.text).not.toContain('undefined');
  });

  it('renders Persian invite role labels', () => {
    const template = getWorkspaceInviteEmailTemplate({
      expiresInDays: 7,
      role: 'member',
      url: 'https://example.com/invite',
      workspaceName: 'تیم نمونه',
    });

    expect(template.html).toContain('عضو');
    expect(template.subject).toContain(BRANDING_NAME_FA);
  });
});

describe('email templates under custom branding', () => {
  afterEach(() => {
    vi.doUnmock('@lobechat/business-const');
    vi.resetModules();
  });

  // These templates never pass through i18next, so the locale brand
  // post-processor can't reach them — every brand mention has to come from the
  // slot. Render each one under a renamed brand and require no upstream name
  // anywhere in what is mailed.
  it('mail no upstream brand name in the subject, HTML or plain text', async () => {
    vi.resetModules();
    vi.doMock('@lobechat/business-const', async (importOriginal) => ({
      ...(await importOriginal<typeof BusinessConst>()),
      BRANDING_NAME: 'Acme',
      COPYRIGHT_FULL: '© Acme Inc. All rights reserved.',
      ORG_NAME: 'Acme Inc',
    }));
    // Under vitest 5 a `doMock` only lands once the test file itself imports
    // something, so pull the mocked module in before the templates.
    await import('@lobechat/business-const');
    const T = await import('./index');

    const rendered = [
      T.getChangeEmailVerificationTemplate({ expiresInSeconds: 3600, url: 'https://x.test' }),
      T.getMagicLinkEmailTemplate({ expiresInSeconds: 600, url: 'https://x.test' }),
      T.getResetPasswordEmailTemplate({ url: 'https://x.test' }),
      T.getVerificationEmailTemplate({ expiresInSeconds: 3600, url: 'https://x.test' }),
      T.getVerificationOTPEmailTemplate({ expiresInSeconds: 600, otp: '123456' }),
      T.getWorkspaceInviteEmailTemplate({
        expiresInDays: 7,
        role: 'member',
        url: 'https://x.test',
        workspaceName: 'WS',
      }),
      T.getWorkspaceMemberRemovedEmailTemplate({ reason: 'removed_by_owner', workspaceName: 'WS' }),
    ];

    for (const { html, subject, text } of rendered) {
      for (const part of [html, subject, text]) {
        expect(part).not.toMatch(/LobeHub|LobeChat|Lobe AI/);
      }
      expect(html).toContain('Acme');
    }
  });
});
