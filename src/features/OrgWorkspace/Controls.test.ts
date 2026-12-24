import { readFileSync } from 'node:fs';
import path from 'node:path';

import { fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { AmountInput, Directory } from './Controls';
import { orgStyles } from './styles';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'fa-IR' },
    t: (key: string) => key,
  }),
}));

describe('OrgWorkspace Controls layout and RTL input alignment', () => {
  it('connects AmountInput label and applies RTL right-alignment to its LTR input', () => {
    const onChange = vi.fn();
    render(
      createElement(AmountInput, {
        label: 'مبلغ تأییدشده',
        onChange,
        unit: 'usd',
        value: '15',
      }),
    );

    const input = screen.getByLabelText('مبلغ تأییدشده');
    expect(input).toHaveAttribute('dir', 'ltr');
    expect(input.closest(`.${orgStyles.ltrInput.split(' ')[0]}`)).not.toBeNull();
  });

  it('constrains Directory search input inside searchField and filters matching rows', () => {
    render(
      createElement(Directory<{ id: string; name: string }>, {
        empty: 'empty',
        render: (row) => createElement('span', null, row.name),
        rows: [
          { id: '1', name: 'سارا محمدی' },
          { id: '2', name: 'علی رضایی' },
        ],
        search: (row) => row.name,
      }),
    );

    const search = screen.getByPlaceholderText('workspace.search');
    expect(search.closest(`.${orgStyles.searchField.split(' ')[0]}`)).not.toBeNull();

    fireEvent.change(search, { target: { value: 'سارا' } });
    expect(screen.getByText('سارا محمدی')).toBeInTheDocument();
    expect(screen.queryByText('علی رضایی')).not.toBeInTheDocument();
  });

  it('defines bounded form widths and RTL right-alignment for LTR inputs and placeholders', () => {
    const source = readFileSync(path.resolve(import.meta.dirname, 'styles.ts'), 'utf8');

    expect(source).toContain('&:dir(rtl) input');
    expect(source).toContain('&:dir(rtl) input::placeholder');
    expect(source).toContain('text-align: right;');
    expect(source).toContain('max-width: 320px;');
    expect(source).toContain('max-width: 560px;');
    expect(source).toContain('width: fit-content;');
  });
});
