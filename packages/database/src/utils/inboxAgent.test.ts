import { DEFAULT_INBOX_AVATAR, INBOX_SESSION_ID } from '@lobechat/const';
import { describe, expect, it } from 'vitest';

import { normalizeInboxAgentAvatar } from './inboxAgent';

describe('normalizeInboxAgentAvatar', () => {
  it.each([
    null,
    '',
    '   ',
    '/avatars/lobe-ai.png',
    '/icons/icon-192x192.png',
    '/favicon_io/android-chrome-192x192.png',
    '🐦‍🔥',
  ])('normalizes blank or legacy inbox avatar %s to DEFAULT_INBOX_AVATAR', (legacyAvatar) => {
    expect(normalizeInboxAgentAvatar(legacyAvatar, { slug: INBOX_SESSION_ID })).toBe(
      DEFAULT_INBOX_AVATAR,
    );
  });

  it('preserves a user-chosen custom avatar on the inbox agent', () => {
    expect(normalizeInboxAgentAvatar('🦊', { slug: INBOX_SESSION_ID })).toBe('🦊');
    expect(
      normalizeInboxAgentAvatar('https://cdn.example.com/custom.png', { slug: INBOX_SESSION_ID }),
    ).toBe('https://cdn.example.com/custom.png');
  });

  it('leaves non-inbox agents untouched', () => {
    expect(normalizeInboxAgentAvatar('🐦‍🔥', { slug: 'custom-agent' })).toBe('🐦‍🔥');
    expect(normalizeInboxAgentAvatar(null, { slug: 'custom-agent' })).toBeNull();
  });
});
