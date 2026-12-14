import { describe, expect, it } from 'vitest';

import {
  AGENTS_OFFICIAL_URL,
  BASE_PROVIDER_DOC_URL,
  CHANNEL_URL,
  DOWNLOAD_URL,
  FEEDBACK,
  GITHUB,
  GITHUB_ISSUES,
  isOfficialCloudServer,
  isUpstreamLink,
  mailTo,
  OFFICIAL_CLOUD_URL,
  RELEASES_URL,
  WORKSPACE_OFFICIAL_URL,
} from './url';

describe('isOfficialCloudServer', () => {
  it('recognizes the deployment and its subdomains', () => {
    expect(isOfficialCloudServer(OFFICIAL_CLOUD_URL)).toBe(true);
    expect(isOfficialCloudServer(`https://staging.${new URL(OFFICIAL_CLOUD_URL).hostname}/`)).toBe(
      true,
    );
    expect(
      isOfficialCloudServer(`https://${new URL(OFFICIAL_CLOUD_URL).hostname}.invalid.example`),
    ).toBe(false);
  });
  it.each(['https://app.lobehub.com', 'https://lobehub.com', 'not a url', '', undefined])(
    'does not treat %s as PanaChat',
    (url) => expect(isOfficialCloudServer(url)).toBe(false),
  );
});

describe('product destinations', () => {
  it('offers contact links only for configured product mailboxes', () => {
    expect(mailTo('')).toBe('');
    expect(mailTo('  ')).toBe('');
    expect(mailTo('support@lobehub.com')).toBe('');
    expect(mailTo(' help@example.org ')).toBe('mailto:help@example.org');
  });

  it('keeps marketplace shares in this web deployment', () => {
    expect(AGENTS_OFFICIAL_URL).toBe(`${window.location.origin}/marketplace/agent`);
    expect(WORKSPACE_OFFICIAL_URL).toBe(`${window.location.origin}/marketplace/workspace`);
  });

  it('only offers PanaChat project and download links', () => {
    expect(GITHUB).toBe('https://github.com/Panafor-Ai-Team/Aico');
    expect(GITHUB_ISSUES).toBe(`${GITHUB}/issues/new`);
    expect(FEEDBACK).toBe(GITHUB_ISSUES);
    expect(RELEASES_URL).toBe(`${GITHUB}/releases`);
    expect(DOWNLOAD_URL.default).toBe(RELEASES_URL);
    for (const url of [BASE_PROVIDER_DOC_URL, ...Object.values(DOWNLOAD_URL)]) {
      expect(url).not.toMatch(/lobehub|lobechat|testflight/i);
    }
  });

  it.each([
    'https://Market.LobeHub.com./plugins',
    '//lobechat.com/path',
    'https://github.com/LobeHub/lobe-chat',
    'mailto:support@lobehub.com',
    'https://lobehub.com',
    'https://www.lobe.chat',
    'https://github.com/%6Cobehub/skills',
    'https://x.com/lobehub',
    'lobehub.com/docs',
    'github.com/lobehub/lobehub',
    'https://codeload.github.com/lobehub/project',
    'https://play.google.com/store/apps/details?id=com.lobehub.app',
  ])('rejects upstream destinations in catalog data: %s', (url) =>
    expect(isUpstreamLink(url)).toBe(true),
  );

  it.each([
    '/marketplace/mcp',
    'https://notlobehub.com',
    'https://lobehub.com.example.com',
    'https://github.com/lobehub-examples',
    'https://api.example.com/mcp',
  ])('preserves unrelated links: %s', (url) => expect(isUpstreamLink(url)).toBe(false));
});

describe('CHANNEL_URL', () => {
  it('builds the channel and thread paths', () => {
    expect(CHANNEL_URL('chn_1')).toBe('/channels/chn_1');
    expect(CHANNEL_URL('chn_1', 'cht_1')).toBe('/channels/chn_1/threads/cht_1');
  });

  it('opens a project Channel inside its project', () => {
    expect(CHANNEL_URL('chn_1', null, 'pro_1')).toBe('/project/pro_1/channels/chn_1');
    expect(CHANNEL_URL('chn_1', 'cht_1', 'pro_1')).toBe(
      '/project/pro_1/channels/chn_1/threads/cht_1',
    );
  });
});
