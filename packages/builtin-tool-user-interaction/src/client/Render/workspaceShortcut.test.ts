import { describe, expect, it, vi } from 'vitest';

import { getWorkspaceShortcut } from './workspaceShortcut';

describe('workspace shortcuts', () => {
  it('resolves the actual destination from the current navigation', () => {
    const item = {
      key: 'community',
      title: 'Installed skills',
      url: '/marketplace/installed',
      icon: null,
    };
    expect(getWorkspaceShortcut('marketplace', [item])).toBe(item);
    expect(getWorkspaceShortcut('marketplace', [{ ...item, hidden: true }])).toBeUndefined();
    expect(getWorkspaceShortcut('projects', [item])).toBeUndefined();
  });

  it('keeps search behind the user click', () => {
    const onClick = vi.fn();
    const item = { key: 'search', onClick, title: 'Search', icon: null };
    expect(getWorkspaceShortcut('search', [item])).toBe(item);
    expect(onClick).not.toHaveBeenCalled();
  });
});
