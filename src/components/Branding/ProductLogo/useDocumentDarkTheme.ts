import { useSyncExternalStore } from 'react';

const readIsDarkTheme = (): boolean => {
  if (typeof document === 'undefined') return false;

  const theme = document.documentElement.dataset.theme;
  if (theme === 'dark') return true;
  if (theme === 'light') return false;

  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
};

const subscribeDocumentTheme = (onStoreChange: () => void) => {
  if (typeof document === 'undefined') return () => {};

  const observer = new MutationObserver(onStoreChange);
  observer.observe(document.documentElement, {
    attributeFilter: ['data-theme'],
    attributes: true,
  });

  const mediaQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : undefined;
  mediaQuery?.addEventListener?.('change', onStoreChange);

  return () => {
    observer.disconnect();
    mediaQuery?.removeEventListener?.('change', onStoreChange);
  };
};

/**
 * Tracks whether the document is currently in dark mode (`data-theme="dark"`,
 * falling back to `prefers-color-scheme: dark` before the attribute is set).
 * Works outside ThemeProvider contexts (e.g., splash/loading, Share, Workbench,
 * popups, and unit tests).
 */
export const useDocumentDarkTheme = (): boolean =>
  useSyncExternalStore(subscribeDocumentTheme, readIsDarkTheme, () => false);
