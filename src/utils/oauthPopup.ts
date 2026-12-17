import { isDesktop } from '@lobechat/const';

const OAUTH_POPUP_FEATURES = 'width=600,height=700';

/**
 * Popup opened synchronously from a user click (for example `+` in the Apps
 * catalog) before navigating to the detail page that runs the OAuth flow.
 * Keeping the handle across the client-side navigation preserves browser user
 * activation so popup blockers do not swallow the OAuth window.
 */
let pendingPopup: { identifier: string; popup: Window } | null = null;

/**
 * Opens a placeholder OAuth popup synchronously during a user gesture.
 * Returns `undefined` on Electron desktop where `window.open` forwards
 * `http(s)://` URLs directly to the system browser and denies `about:blank`.
 */
export const openSkillOAuthPopup = (name = 'lobe-skill-oauth'): Window | null | undefined => {
  if (isDesktop) return undefined;
  return window.open('about:blank', name, OAUTH_POPUP_FEATURES);
};

export const closeSkillOAuthPopup = (popup: Window | null | undefined): void => {
  if (popup && !popup.closed) {
    popup.close();
  }
};

export const stashPendingSkillOAuthPopup = (
  identifier: string,
  popup: Window | null | undefined,
): void => {
  if (pendingPopup && pendingPopup.popup !== popup) {
    closeSkillOAuthPopup(pendingPopup.popup);
  }
  pendingPopup = popup && !popup.closed ? { identifier, popup } : null;
};

export const takePendingSkillOAuthPopup = (identifier: string): Window | undefined => {
  if (!pendingPopup || pendingPopup.identifier !== identifier) return undefined;
  const { popup } = pendingPopup;
  pendingPopup = null;
  return popup.closed ? undefined : popup;
};

/**
 * Navigates a pre-opened popup to `redirectUrl`, or opens a new window when
 * none was pre-opened (e.g. Electron desktop). Returns the popup handle, or
 * `null` if the browser blocked it (or Electron denied an in-app window after
 * opening the URL in the system browser).
 */
export const navigateSkillOAuthPopup = (
  redirectUrl: string,
  preopenedPopup?: Window | null,
): Window | null => {
  if (preopenedPopup && !preopenedPopup.closed) {
    try {
      preopenedPopup.location.href = redirectUrl;
      preopenedPopup.focus?.();
      return preopenedPopup;
    } catch {
      closeSkillOAuthPopup(preopenedPopup);
    }
  }

  return window.open(redirectUrl, '_blank', OAUTH_POPUP_FEATURES);
};
