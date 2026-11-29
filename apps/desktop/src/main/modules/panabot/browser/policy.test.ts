import { describe, expect, it } from 'vitest';

import { browserAddress, browserPartition, checkedViewport } from './policy';

describe('PanaBot browser policy', () => {
  it('separates cookies between bots, identities, personal and organization workspaces', () => {
    const target = { botId: 'one', scope: { organizationId: null, ownerKey: 'viewer' } };
    const personal = browserPartition(target);
    expect(browserPartition(target)).toBe(personal);
    const alternatives = [
      browserPartition({ ...target, botId: 'two' }),
      browserPartition({ ...target, scope: { ...target.scope, organizationId: 'org' } }),
      browserPartition({ ...target, scope: { ...target.scope, ownerKey: 'other' } }),
    ];
    expect(new Set([personal, ...alternatives]).size).toBe(4);
    expect(personal).toMatch(/^persist:panabot-browser-[a-f\d]{64}$/u);
  });

  it.each([
    'file:///tmp/a.txt',
    'app://renderer',
    'http://example.test',
    'https://localhost/',
    'https://a.localhost/',
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://info@example.test/',
    'https://printer.internal/',
    'https://machine.local/',
  ])('rejects addresses outside the supported browser boundary', (address) => {
    expect(() => browserAddress(address)).toThrow('PANABOT_BROWSER_URL');
  });

  it('preserves legitimate website paths and applies window zoom and clip boundaries', () => {
    expect(browserAddress('https://example.test/a?day=monday').href).toBe(
      'https://example.test/a?day=monday',
    );
    const bounds = { height: 30, width: 80, x: 10, y: 0 };
    expect(checkedViewport(bounds, [200, 160], 2)).toEqual({ height: 60, width: 160, x: 20, y: 0 });
    expect(checkedViewport(bounds, [80, 50])).toBeNull();
    expect(checkedViewport(null, [80, 50])).toBeNull();
    expect(() => checkedViewport({ ...bounds, width: Infinity }, [500, 500])).toThrow();
  });
});
