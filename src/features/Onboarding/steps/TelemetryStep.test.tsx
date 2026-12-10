// @vitest-environment happy-dom
import { getLocalizedBrandingInboxName, getLocalizedBrandingName } from '@lobechat/business-const';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import TelemetryStep from './TelemetryStep';

const capturedSentences: string[][] = [];

vi.mock('react-i18next', () => ({
  Trans: ({ i18nKey }: { i18nKey: string }) => <span>{i18nKey}</span>,
  useTranslation: () => ({
    i18n: { language: 'fa-IR' },
    t: (key: string, opts?: Record<string, string>) => {
      if (key === 'telemetry.title') return `سلام، من ${opts?.name ?? ''} هستم`;
      if (key === 'telemetry.rows.privacy.title')
        return `بیاین با هم ${opts?.appName ?? ''} رو بهتر کنیم`;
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

vi.mock('@/store/user', () => ({
  useUserStore: (selector: (s: { updateGeneralConfig: () => void }) => unknown) =>
    selector({ updateGeneralConfig: vi.fn() }),
}));

describe('TelemetryStep', () => {
  it('uses ScriptAwareTypewriter with localized branding for RTL languages', () => {
    capturedSentences.length = 0;

    render(<TelemetryStep onNext={vi.fn()} />);

    const expectedInbox = getLocalizedBrandingInboxName('fa-IR');
    const expectedBrand = getLocalizedBrandingName('fa-IR');

    expect(screen.getByTestId('script-aware-typewriter').textContent).toBe(
      `سلام، من ${expectedInbox} هستم`,
    );
    expect(screen.getByText(`بیاین با هم ${expectedBrand} رو بهتر کنیم`)).toBeTruthy();
  });
});
