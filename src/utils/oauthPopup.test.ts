/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  closeSkillOAuthPopup,
  navigateSkillOAuthPopup,
  openSkillOAuthPopup,
  stashPendingSkillOAuthPopup,
  takePendingSkillOAuthPopup,
} from './oauthPopup';

const createFakePopup = (closed = false) =>
  ({
    close: vi.fn(),
    closed,
    focus: vi.fn(),
    location: { href: 'about:blank' },
  }) as unknown as Window;

describe('oauthPopup', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    stashPendingSkillOAuthPopup('reset', null);
  });

  afterEach(() => {
    stashPendingSkillOAuthPopup('reset', null);
  });

  it('opens an about:blank popup synchronously on web', () => {
    const popup = createFakePopup();
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(popup);

    expect(openSkillOAuthPopup()).toBe(popup);
    expect(openSpy).toHaveBeenCalledWith('about:blank', 'lobe-skill-oauth', 'width=600,height=700');
  });

  it('stashes and hands off a pending popup once for the matching identifier', () => {
    const popup = createFakePopup();
    stashPendingSkillOAuthPopup('gmail', popup);

    expect(takePendingSkillOAuthPopup('slack')).toBeUndefined();
    expect(takePendingSkillOAuthPopup('gmail')).toBe(popup);
    expect(takePendingSkillOAuthPopup('gmail')).toBeUndefined();
  });

  it('closes a prior stashed popup when stashing a replacement', () => {
    const first = createFakePopup();
    const second = createFakePopup();

    stashPendingSkillOAuthPopup('gmail', first);
    stashPendingSkillOAuthPopup('slack', second);

    expect(first.close).toHaveBeenCalledTimes(1);
    expect(takePendingSkillOAuthPopup('slack')).toBe(second);
  });

  it('navigates a pre-opened popup without calling window.open again', () => {
    const popup = createFakePopup();
    const openSpy = vi.spyOn(window, 'open');

    const result = navigateSkillOAuthPopup('https://backend.composio.dev/auth/123', popup);

    expect(result).toBe(popup);
    expect(popup.location.href).toBe('https://backend.composio.dev/auth/123');
    expect(popup.focus).toHaveBeenCalledTimes(1);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('falls back to window.open when no open pre-opened popup is available', () => {
    const opened = createFakePopup();
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(opened);

    const result = navigateSkillOAuthPopup(
      'https://backend.composio.dev/auth/123',
      createFakePopup(true),
    );

    expect(result).toBe(opened);
    expect(openSpy).toHaveBeenCalledWith(
      'https://backend.composio.dev/auth/123',
      '_blank',
      'width=600,height=700',
    );
  });

  it('closes an open popup safely via closeSkillOAuthPopup', () => {
    const popup = createFakePopup();
    closeSkillOAuthPopup(popup);
    expect(popup.close).toHaveBeenCalledTimes(1);
  });
});
