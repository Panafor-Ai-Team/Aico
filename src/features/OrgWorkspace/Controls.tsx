import {
  Block,
  Button,
  confirmModal,
  Flexbox,
  Input,
  Pagination,
  Select,
  Text,
  toast,
} from '@lobehub/ui';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  extractErrorCodeCandidate,
  resolveAicoErrorMessage,
} from '@/business/client/resolveAicoErrorMessage';
import { aicoPanelStyles } from '@/features/AicoPanels';

import { actionError, compactCredit, type CreditUnit, formatCredit, parseAmount } from './policy';
import type { Period } from './types';

export const creditSummary = (micro: number | string, language: string, unit: CreditUnit) => (
  <bdi dir="ltr" title={formatCredit(micro, language, unit)}>
    {compactCredit(micro, language, unit)}
  </bdi>
);

export const Panel = ({ title, children }: { children: ReactNode; title: ReactNode }) => (
  <Block className={aicoPanelStyles.section} variant="outlined">
    <Flexbox gap={12} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <Text strong as="h2" fontSize={16} style={{ margin: 0 }}>
        {title}
      </Text>
      {children}
    </Flexbox>
  </Block>
);

export const PeriodInput = ({
  value,
  onChange,
}: {
  value: Period;
  onChange: (period: Period) => void;
}) => {
  const { t } = useTranslation('aico');
  return (
    <Select
      label={t('org.allocatePeriod')}
      value={value}
      options={(['daily', 'weekly', 'monthly'] as const).map((period) => ({
        label: t(`org.period.${period}`),
        value: period,
      }))}
      onChange={onChange}
    />
  );
};

export const AmountInput = ({
  unit,
  value,
  onChange,
  label,
}: {
  unit: CreditUnit;
  label?: string;
  value: string;
  onChange: (value: string) => void;
}) => {
  const { t, i18n } = useTranslation('aico');
  const invalid = value !== '' && parseAmount(value, unit) === undefined;
  return (
    <Flexbox gap={4}>
      <label>
        {label ?? t(unit === 'usd' ? 'org.amountUsd' : 'org.amountPi')}
        <Input
          aria-invalid={invalid}
          dir="ltr"
          inputMode={unit === 'usd' ? 'decimal' : 'numeric'}
          value={value}
          onChange={({ target }) =>
            onChange(
              unit === 'usd' && i18n.language.startsWith('fr')
                ? target.value.replace(',', '.')
                : target.value,
            )
          }
        />
      </label>
      {invalid && (
        <Text role="alert" type="danger">
          {t(unit === 'usd' ? 'workspace.invalidAmountUsd' : 'workspace.invalidAmount')}
        </Text>
      )}
    </Flexbox>
  );
};

interface ActionProps {
  action: () => Promise<unknown>;
  children: string;
  confirmation?: string;
  danger?: boolean;
  disabled?: boolean;
  onSaved?: () => void;
  primary?: boolean;
  refresh?: () => Promise<unknown>;
  success?: string;
}

export const Action = ({
  action,
  children,
  confirmation,
  danger,
  disabled,
  onSaved,
  primary,
  refresh,
  success,
}: ActionProps) => {
  const { t } = useTranslation('aico');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const run = async () => {
    if (locked.current || disabled) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      onSaved?.();
      if (success) toast.success(success);
    } catch (cause) {
      const key = actionError(extractErrorCodeCandidate(cause));
      setError(key ? t(key) : (resolveAicoErrorMessage(cause, t) ?? t('workspace.saveFailed')));
      return;
    } finally {
      try {
        await refresh?.();
      } catch {
        toast.error(t('workspace.refreshFailed'));
      }
      setBusy(false);
      locked.current = false;
    }
  };
  return (
    <Flexbox align="start" gap={4}>
      <Button
        danger={danger}
        disabled={disabled || busy}
        loading={busy}
        type={primary ? 'primary' : 'default'}
        onClick={() => {
          if (!confirmation) return void run();
          confirmModal({
            cancelText: t('org.sweep.cancel'),
            content: confirmation,
            okText: children,
            onOk: run,
            title: children,
          });
        }}
      >
        {children}
      </Button>
      {error && (
        <Text role="alert" type="danger">
          {error}
        </Text>
      )}
    </Flexbox>
  );
};

export const Failure = ({ retry }: { retry: () => Promise<unknown> }) => {
  const { t } = useTranslation('aico');
  return (
    <Flexbox align="start" gap={12}>
      <Text role="alert">{t('workspace.refreshFailed')}</Text>
      <Button onClick={() => void retry().catch(() => undefined)}>{t('billing.retry')}</Button>
    </Flexbox>
  );
};

export function Directory<T extends { id: string }>({
  rows,
  search,
  render,
  empty,
}: {
  empty: string;
  render: (row: T) => ReactNode;
  rows: readonly T[];
  search?: (row: T) => string;
}) {
  const { t } = useTranslation('aico');
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const matches =
    search && query.trim()
      ? rows.filter((row) => search(row).toLowerCase().includes(query.trim().toLowerCase()))
      : rows;
  const size = 12;
  const current = Math.max(1, Math.min(page, Math.ceil(matches.length / size)));
  return (
    <Flexbox gap={12}>
      {search && (
        <Input
          aria-label={t('workspace.search')}
          placeholder={t('workspace.search')}
          value={query}
          onChange={(event) => {
            setPage(1);
            setQuery(event.target.value);
          }}
        />
      )}
      {matches.slice((current - 1) * size, current * size).map((row) => (
        <Flexbox gap={8} key={row.id} paddingBlock={8}>
          {render(row)}
        </Flexbox>
      ))}
      {!matches.length && (
        <Text role="status" type="secondary">
          {rows.length ? t('workspace.noMatches') : empty}
        </Text>
      )}
      {matches.length > size && (
        <Pagination
          simple
          current={current}
          pageSize={size}
          showSizeChanger={false}
          total={matches.length}
          onChange={setPage}
        />
      )}
    </Flexbox>
  );
}
