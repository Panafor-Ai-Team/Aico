// @vitest-environment happy-dom
import { BRANDING_PROVIDER } from '@lobechat/business-const';
import { render, screen } from '@testing-library/react';
import type { AiModelForSelect, Pricing } from 'model-bank';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isolateLtr } from '@/features/AicoBilling/piToken';

import { MetaColumnsContext } from '../metaColumns';
import { ModelRowMeta } from '../ModelRowMeta';

const language = vi.hoisted(() => ({ current: 'fa-IR' }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: language.current },
    t: (key: string) => key,
  }),
}));

vi.mock('@/business/client/hooks/useBusinessModelPricing', () => ({
  useBusinessModelPricing:
    () =>
    ({ pricing }: { pricing?: Pricing }) =>
      pricing,
}));

vi.mock('@/business/client/hooks/useBusinessModelRating', () => ({
  useBusinessModelRating: () => () => undefined,
}));

vi.mock('@/features/AicoBilling/useCvcTokensPerUsd', () => ({
  useCvcTokensPerUsd: () => 25_000_000,
}));

const fixedPricing = (input: number, output = input): Pricing =>
  ({
    currency: 'USD',
    units: [
      { name: 'textInput', rate: input, strategy: 'fixed', unit: 'millionTokens' },
      { name: 'textOutput', rate: output, strategy: 'fixed', unit: 'millionTokens' },
    ],
  }) as Pricing;

describe('ModelRowMeta managed coefficient', () => {
  beforeEach(() => {
    language.current = 'fa-IR';
  });

  it.each([
    ['en-US', 0.06, 0.06, '×1.5'],
    ['en-GB', 0.04, 0.16, '↑×1 ↓×4'],
    ['fa-IR', 0.06, 0.06, '×1.5'],
    ['fr-FR', 0.04, 0.16, '↑1× ↓4×'],
  ] as const)('renders the multiplier in %s order', (locale, input, output, label) => {
    language.current = locale;
    const model = { id: 'test-model', pricing: fixedPricing(input, output) } as AiModelForSelect;
    render(
      <MetaColumnsContext value={{ price: true, rating: false }}>
        <ModelRowMeta model={model} provider={BRANDING_PROVIDER} />
      </MetaColumnsContext>,
    );
    expect(screen.getByText(isolateLtr(label))).toBeTruthy();
  });

  it('renders the LTR-isolated CVC coefficient for managed models', () => {
    const model = {
      id: 'claude-sonnet-4-6',
      pricing: fixedPricing(0.16),
    } as AiModelForSelect;

    render(
      <MetaColumnsContext value={{ price: true, rating: false }}>
        <ModelRowMeta model={model} provider={BRANDING_PROVIDER} />
      </MetaColumnsContext>,
    );

    expect(screen.getByText(isolateLtr('×4'))).toBeTruthy();
  });

  it('renders separate input and output coefficients when they differ', () => {
    const model = {
      id: 'gpt-5',
      pricing: fixedPricing(0.04, 0.16),
    } as AiModelForSelect;

    render(
      <MetaColumnsContext value={{ price: true, rating: false }}>
        <ModelRowMeta model={model} provider={BRANDING_PROVIDER} />
      </MetaColumnsContext>,
    );

    expect(screen.getByText(isolateLtr('↑×1 ↓×4'))).toBeTruthy();
  });
});
