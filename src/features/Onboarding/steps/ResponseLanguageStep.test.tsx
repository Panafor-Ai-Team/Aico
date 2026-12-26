import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ResponseLanguageStep from './ResponseLanguageStep';

const mocks = vi.hoisted(() => ({
  currentLanguage: 'fa-IR',
  preloadLang: vi.fn(),
  setSettings: vi.fn().mockResolvedValue(undefined),
  switchLocale: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@lobehub/editor/react', () => ({
  SendButton: ({ disabled, onClick }: { disabled?: boolean; onClick?: () => void }) => (
    <button disabled={disabled} type="button" onClick={onClick}>
      send-language
    </button>
  ),
}));

vi.mock('@lobehub/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@lobehub/ui')>();
  return {
    ...actual,
    Select: ({
      onChange,
      options,
      value,
    }: {
      onChange?: (val: string) => void;
      options?: Array<{ label: string; value: string }>;
      value?: string;
    }) => (
      <select
        aria-label="app-language-select"
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
      >
        {options?.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    ),
  };
});

vi.mock('@/store/global', () => ({
  useGlobalStore: (selector: (s: unknown) => unknown) =>
    selector({
      currentLanguage: mocks.currentLanguage,
      switchLocale: mocks.switchLocale,
    }),
}));

vi.mock('@/store/global/selectors', () => ({
  globalGeneralSelectors: {
    currentLanguage: (s: { currentLanguage: string }) => s.currentLanguage,
  },
}));

vi.mock('@/store/user', () => ({
  useUserStore: (selector: (s: { setSettings: typeof mocks.setSettings }) => unknown) =>
    selector({ setSettings: mocks.setSettings }),
}));

vi.mock('@/utils/client/preloadLang', () => ({
  preloadLang: (...args: unknown[]) => mocks.preloadLang(...args),
}));

vi.mock('../components/LobeMessage', () => ({
  default: ({ sentences }: { sentences: string[] }) => <h1>{sentences[0]}</h1>,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.currentLanguage = 'fa-IR';
  mocks.setSettings.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe('ResponseLanguageStep (Program Language)', () => {
  it('switches the app UI locale immediately when a language is picked and completes the common gate on Next', async () => {
    const onNext = vi.fn();
    render(<ResponseLanguageStep onBack={vi.fn()} onNext={onNext} />);

    const select = screen.getByLabelText('app-language-select');
    expect(select).toHaveValue('fa-IR');

    fireEvent.change(select, { target: { value: 'en-US' } });
    expect(mocks.preloadLang).toHaveBeenCalledWith('en-US');
    expect(mocks.switchLocale).toHaveBeenCalledWith('en-US');

    fireEvent.click(screen.getByRole('button', { name: 'send-language' }));

    await waitFor(() => expect(mocks.setSettings).toHaveBeenCalledWith({
      general: { responseLanguage: '' },
    }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });
});
