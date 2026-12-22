import { expect, it } from 'vitest';

import { reportPreset, validRange } from './dates';

it('resolves preset dates across the Tehran midnight and Persian new year', () => {
  const now = new Date('2025-03-20T21:00:00Z');
  expect(reportPreset('week', 'en-US', 'Asia/Tehran', now)).toEqual({
    from: '2025-03-15',
    to: '2025-03-21',
  });
  expect(reportPreset('month', 'fa-IR', 'Asia/Tehran', now)).toEqual({
    from: '2025-03-21',
    to: '2025-03-21',
  });
  expect(reportPreset('previous', 'fa-IR', 'Asia/Tehran', now)).toEqual({
    from: '2025-02-19',
    to: '2025-03-20',
  });
  expect(reportPreset('quarter', 'fr-FR', 'UTC', now)).toEqual({
    from: '2025-01-01',
    to: '2025-03-20',
  });
});

it('refuses invalid or reversed dates and bounds the inclusive interval', () => {
  expect(validRange('2024-01-01', '2024-12-31')).toBe(true);
  expect(validRange('2024-01-01', '2025-01-01')).toBe(false);
  expect(validRange('2024-01-01', '2024-02-31')).toBe(false);
  expect(validRange('2024-01-01', '2023-12-31')).toBe(false);
});
