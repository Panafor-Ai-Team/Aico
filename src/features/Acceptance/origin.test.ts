import { describe, expect, it } from 'vitest';

import { acceptanceOrigin } from './origin';

describe('acceptanceOrigin', () => {
  it.each(['https://lobehub.com', 'https://lobehub.com/', 'https://app.lobehub.com'])(
    'never sends a report to %s',
    (url) => {
      expect(acceptanceOrigin(url)).toBe('');
    },
  );

  it('keeps every other origin', () => {
    expect(acceptanceOrigin('https://chat.example.com')).toBe('https://chat.example.com');
    expect(acceptanceOrigin('http://localhost:3010')).toBe('http://localhost:3010');
    expect(acceptanceOrigin('')).toBe('');
  });
});
