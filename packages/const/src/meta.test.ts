import { describe, expect, it } from 'vitest';

import { DEFAULT_PANACHAT_LOGO_URL, isLegacyInboxAvatar, isPanaChatBrandAvatar } from './meta';

describe('PanaChat inbox & brand avatar helpers', () => {
  it.each([
    '/avatars/lobe-ai.png',
    '/icons/icon-192x192.png',
    '/favicon_io/android-chrome-192x192.png',
    '🐦‍🔥',
  ])('identifies %s as a legacy inbox avatar', (avatar) => {
    expect(isLegacyInboxAvatar(avatar)).toBe(true);
  });

  it.each(['🦊', 'https://example.com/avatar.png', DEFAULT_PANACHAT_LOGO_URL, '', null, undefined])(
    'does not treat %s as a legacy inbox avatar',
    (avatar) => {
      expect(isLegacyInboxAvatar(avatar)).toBe(false);
    },
  );

  it.each([
    DEFAULT_PANACHAT_LOGO_URL,
    '/avatars/lobe-ai.png',
    '/icons/icon-192x192.png',
    '/favicon_io/android-chrome-192x192.png',
  ])('identifies %s as a PanaChat brand avatar for vector mark rendering', (avatar) => {
    expect(isPanaChatBrandAvatar(avatar)).toBe(true);
  });

  it.each(['🦊', '🐦‍🔥', 'https://example.com/custom.png', '/avatars/agent-default.png', null])(
    'does not treat %s as a PanaChat brand avatar',
    (avatar) => {
      expect(isPanaChatBrandAvatar(avatar)).toBe(false);
    },
  );
});
