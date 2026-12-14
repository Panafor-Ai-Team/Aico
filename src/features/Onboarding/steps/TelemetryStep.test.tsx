// @vitest-environment happy-dom
import { getLocalizedBrandingInboxName, getLocalizedBrandingName } from '@lobechat/business-const';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import TelemetryStep from './TelemetryStep';

const capturedSentences: string[][] = [];

vi.mock('react-i18next', () => ({
  Trans: ({ i18nKey }: { i18nKey: string }) => <span>{i18nKey}</span>,
  useTranslation: () => ({
    i18n: { language: 'fa-IR' },
    t: (key: string, opts?: Record<string, string>) => {
      if (key === 'telemetry.title') return `سلام، من ${opts?.name ?? ''} هستم`;
      if (key === 'telemetry.rows.privacy.title')
        return `ارسال داده‌های ناشناس برای بهبود ${opts?.appName ?? ''}`;
      return key;
    },
  }),
}));

vi.mock('@/components/Branding', () => ({
  ProductLogo: () => <div data-testid="product-logo" />,
}));

vi.mock('@/components/ScriptAwareTypewriter', () => ({
  default: ({ sentences }: { sentences: string[] }) => {
    capturedSentences.push(sentences);
    return <span data-testid="script-aware-typewriter">{sentences[0]}</span>;
  },
}));

const updateGeneralConfig = vi.fn();
let savedTelemetry = true;

vi.mock('@/store/user/selectors', () => ({
  userGeneralSettingsSelectors: { telemetry: () => savedTelemetry },
}));

vi.mock('@/store/user', () => ({
  useUserStore: (selector: (s: { updateGeneralConfig: typeof updateGeneralConfig }) => unknown) =>
    selector({ updateGeneralConfig }),
}));

describe('TelemetryStep', () => {
  beforeEach(() => {
    updateGeneralConfig.mockReset().mockResolvedValue(undefined);
    savedTelemetry = true;
  });

  it('keeps an opt-out when returning and saves the final choice after toggling twice', async () => {
    savedTelemetry = false;
    const onNext = vi.fn();
    render(<TelemetryStep onNext={onNext} />);
    const label = screen.getByText(/ارسال داده‌های ناشناس/);
    const control = screen.getByRole('switch', { name: label.textContent! });
    const notice = screen.getByText('telemetry.agreement');

    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(notice).not.toBeVisible();
    fireEvent.click(label);
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(notice).toBeVisible();
    fireEvent.click(control);
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(notice).not.toBeVisible();
    expect(updateGeneralConfig).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('telemetry.next'));
    await waitFor(() => expect(onNext).toHaveBeenCalledOnce());
    expect(updateGeneralConfig).toHaveBeenCalledWith({ telemetry: false });
  });

  it('lets the user retry a failed save without losing their choice or advancing early', async () => {
    const onNext = vi.fn();
    render(<TelemetryStep onNext={onNext} />);
    const control = screen.getByRole('switch');
    expect(control).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(control);
    updateGeneralConfig.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByText('telemetry.next'));
    expect(await screen.findByRole('alert')).toHaveTextContent('telemetry.saveFailed');
    expect(onNext).not.toHaveBeenCalled();
    expect(control).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(screen.getByText('telemetry.next'));
    await waitFor(() => expect(onNext).toHaveBeenCalledOnce());
    expect(updateGeneralConfig).toHaveBeenLastCalledWith({ telemetry: false });
  });

  it('uses ScriptAwareTypewriter with localized branding for RTL languages', () => {
    capturedSentences.length = 0;

    render(<TelemetryStep onNext={vi.fn()} />);

    const expectedInbox = getLocalizedBrandingInboxName('fa-IR');
    const expectedBrand = getLocalizedBrandingName('fa-IR');

    expect(screen.getByTestId('script-aware-typewriter').textContent).toBe(
      `سلام، من ${expectedInbox} هستم`,
    );
    expect(screen.getByText(`ارسال داده‌های ناشناس برای بهبود ${expectedBrand}`)).toBeTruthy();
  });
});
