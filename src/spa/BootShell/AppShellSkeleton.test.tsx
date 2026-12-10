// @vitest-environment happy-dom
import { getLocalizedBrandingName } from '@lobechat/business-const';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import AppShellSkeleton from './AppShellSkeleton';

vi.mock('@/const/version', () => ({
  isCustomBranding: true,
  isDesktop: false,
}));

vi.mock('@lobehub/ui/brand', () => ({
  LobeHub: () => <span data-testid="lobehub-brand">LobeHub</span>,
}));

vi.mock('./geometry', () => ({
  readBootShellGeometry: () => ({
    isDark: true,
    navPanelBackground: '#000',
    navPanelWidth: 260,
    showLeftPanel: false,
  }),
}));

vi.mock('./useLoadingHint', () => ({
  useLoadingHint: () => null,
}));

describe('AppShellSkeleton custom branding', () => {
  const originalLang = document.documentElement.lang;

  afterEach(() => {
    document.documentElement.lang = originalLang;
  });

  it('renders localized custom brand name instead of LobeHub when isCustomBranding is true', () => {
    document.documentElement.lang = 'fa-IR';

    render(<AppShellSkeleton />);

    expect(screen.queryByTestId('lobehub-brand')).toBeNull();
    expect(screen.getByText(getLocalizedBrandingName('fa-IR'))).toBeTruthy();
  });
});
