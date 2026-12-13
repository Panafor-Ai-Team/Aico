import { InputNumber } from '@lobehub/ui';
import { fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  formatGroupedNumberInput,
  groupedNumberInputProps,
  parseGroupedNumberInput,
} from './groupedNumberInput';

describe('formatGroupedNumberInput', () => {
  it('groups every three digits', () => {
    expect(formatGroupedNumberInput(1000)).toBe('1,000');
    expect(formatGroupedNumberInput(1_234_567)).toBe('1,234,567');
    expect(formatGroupedNumberInput('1234567.89')).toBe('1,234,567.89');
  });

  it('preserves sign and empty values', () => {
    expect(formatGroupedNumberInput(-12_345)).toBe('-12,345');
    expect(formatGroupedNumberInput(undefined)).toBe('');
    expect(formatGroupedNumberInput('')).toBe('');
    expect(formatGroupedNumberInput(0)).toBe('0');
  });
});

describe('parseGroupedNumberInput', () => {
  it('strips ascii and unicode grouping separators', () => {
    expect(parseGroupedNumberInput('1,234,567.89')).toBe('1234567.89');
    expect(parseGroupedNumberInput('1٬234٬567')).toBe('1234567');
    expect(parseGroupedNumberInput('1 234 567')).toBe('1234567');
  });

  it('normalizes arabic decimal separator', () => {
    expect(parseGroupedNumberInput('12٫5')).toBe('12.5');
  });

  it('returns empty for missing input', () => {
    expect(parseGroupedNumberInput(undefined)).toBe('');
    expect(parseGroupedNumberInput('')).toBe('');
  });
});

it('normalizes pasted Persian amounts before the number field parses them', () => {
  const input = document.createElement('input');
  input.value = '۱٬۲۳۴٫۵';
  const props = groupedNumberInputProps as {
    onInputCapture?: (event: { target: HTMLInputElement }) => void;
  };
  props.onInputCapture?.({ target: input });
  expect(input.value).toEqual('1234.5');
});

it('passes Persian amounts through the actual operator input', () => {
  const onChange = vi.fn();
  const { container } = render(
    createElement(InputNumber, { ...groupedNumberInputProps, onChange }),
  );
  const input = container.querySelector('input:not([type="hidden"])')!;
  fireEvent.input(input, { target: { value: '۱٬۲۳۴' } });
  expect(onChange.mock.calls.at(-1)?.[0]).toBe(1234);
  (input as HTMLInputElement).select();
  fireEvent.paste(input, { clipboardData: { getData: () => '۵٬۶۷۸' } });
  expect(onChange.mock.calls.at(-1)?.[0]).toBe(5678);
});
