import { en } from '@lobehub/ui/es/i18n/resources/index';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useUILocale } from './useUILocale';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'fa-IR' } }),
}));

describe('useUILocale', () => {
  it('provides every built-in control label on first render in Persian', () => {
    const { result } = renderHook(() => useUILocale());
    expect(result.current.direction).toBe('rtl');
    expect(result.current.locale).toBe('fa-IR');
    const labels = result.current.resources?.app;
    const builtin = Object.assign({}, ...Object.values(en));
    expect(Object.keys(builtin).filter((key) => !labels?.[key])).toEqual([]);
    expect(labels?.['datePicker.placeholder']).toBe('انتخاب تاریخ');
  });

  it('switches direction and discards the previous language when switching back', async () => {
    const { result, rerender } = renderHook((lang: string) => useUILocale(lang), {
      initialProps: 'en-US',
    });
    expect(result.current.direction).toBe('ltr');
    await waitFor(() => expect(result.current.resources?.app['modal.cancel']).toBe('Cancel'));
    rerender('fa-IR');
    expect(result.current.direction).toBe('rtl');
    expect(result.current.resources?.app['modal.cancel']).toBe('لغو');
  });
});
