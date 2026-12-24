import { readFileSync } from 'node:fs';
import path from 'node:path';

import { fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { AmountInput, BudgetBar, Directory } from './Controls';
import { orgStyles } from './styles';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'fa-IR' },
    t: (key: string) => key,
  }),
}));

describe('OrgWorkspace Controls layout and RTL input alignment', () => {
  it('connects AmountInput label, applies RTL alignment, and displays live companion credit', () => {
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
    expect(screen.getByRole('status')).toHaveTextContent('۳۰۰M');
  });

  it('shows noBudget text when BudgetBar limit is zero', () => {
    render(
      createElement(BudgetBar, {
        limit: 0,
        unit: 'usd',
        used: 0,
      }),
    );

    expect(screen.getByText('workspace.noBudget')).toBeInTheDocument();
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

  it('defines bounded form widths, RTL input alignment, and TextArea for reason fields', () => {
    const stylesSource = readFileSync(path.resolve(import.meta.dirname, 'styles.ts'), 'utf8');
    const requestsSource = readFileSync(path.resolve(import.meta.dirname, 'Requests.tsx'), 'utf8');
    const memberEditSource = readFileSync(
      path.resolve(import.meta.dirname, 'MemberEdit.tsx'),
      'utf8',
    );

    expect(stylesSource).toContain('&:dir(rtl) input');
    expect(stylesSource).toContain('&:dir(rtl) input::placeholder');
    expect(stylesSource).toContain('text-align: right;');
    expect(stylesSource).toContain('max-width: 320px;');
    expect(stylesSource).toContain('max-width: 560px;');
    expect(stylesSource).toContain('width: fit-content;');

    expect(requestsSource).toContain('<TextArea');
    expect(requestsSource).not.toContain('<Input');
    expect(memberEditSource).toContain('<TextArea');
    expect(memberEditSource).not.toContain('<Input');
  });
});
