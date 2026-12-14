import { describe, expect, it } from 'vitest';

import tabBarStylesSource from '../../Electron/titlebar/TabBar/styles.ts?raw';
import navItemSource from './NavItem.tsx?raw';

describe('NavItem RTL hover mask', () => {
  it('flips the hover fade direction to "to left" in RTL so Persian titles are not masked out', () => {
    expect(navItemSource).toContain('--nav-item-fade-dir: to right;');
    expect(navItemSource).toContain('--nav-item-fade-dir: to left;');
    expect(navItemSource).toContain('var(--nav-item-fade-dir)');
  });

  it('only applies the hover content fade mask when actions are present', () => {
    expect(navItemSource).toContain("data-has-actions={actions ? '' : undefined}");
    expect(navItemSource).toContain('&[data-has-actions]:hover');
  });

  it('flips TabBar title fade mask to "to left" in RTL', () => {
    expect(tabBarStylesSource).toContain(
      'mask-image: linear-gradient(to left, #000 max(60%, calc(100% - 20px)), transparent);',
    );
  });
});
