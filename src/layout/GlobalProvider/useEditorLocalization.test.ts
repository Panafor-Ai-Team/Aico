// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditorLocalization } from './useEditorLocalization';

const useTranslationMock = vi.fn();

vi.mock('react-i18next', () => ({
  useTranslation: (...args: unknown[]) => useTranslationMock(...args),
}));

describe('useEditorLocalization', () => {
  beforeEach(() => {
    useTranslationMock.mockReset();
  });

  it('recomputes editor localization when the lazy editor namespace finishes loading', () => {
    const persianBundle = { 'alert.tip': 'نکته', 'table.delete': 'حذف جدول' };
    const getResourceBundle = vi.fn().mockReturnValueOnce(undefined).mockReturnValue(persianBundle);

    useTranslationMock.mockReturnValueOnce({
      i18n: { getResourceBundle, language: 'fa-IR', resolvedLanguage: 'fa-IR' },
      ready: false,
    });

    const { result, rerender } = renderHook(() => useEditorLocalization());
    expect(result.current).toBeUndefined();

    useTranslationMock.mockReturnValueOnce({
      i18n: { getResourceBundle, language: 'fa-IR', resolvedLanguage: 'fa-IR' },
      ready: true,
    });

    rerender();
    expect(result.current).toEqual(persianBundle);
  });
});
