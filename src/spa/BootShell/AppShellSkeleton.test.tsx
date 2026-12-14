// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';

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

  it('centers the loading hint without RTL-broken insetInlineStart + translateX(-50%)', () => {
    const src = readFileSync(path.join(__dirname, 'AppShellSkeleton.tsx'), 'utf8');
    const hintBlock = src.match(/hint:\s*\{[^}]+\}/)?.[0] ?? '';

    expect(hintBlock).toMatch(/insetInline:\s*0/);
    expect(hintBlock).toMatch(/justifyContent:\s*'center'/);
    expect(hintBlock).not.toMatch(/insetInlineStart/);
    expect(hintBlock).not.toMatch(/translateX/);
  });
});
