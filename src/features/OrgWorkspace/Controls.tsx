import {
  Button,
  confirmModal,
  Flexbox,
  Icon,
  Input,
  Pagination,
  Progress,
  Select,
  Text,
  toast,
} from '@lobehub/ui';
import { Surface } from '@lobehub/ui/dashboard';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { SearchIcon } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  extractErrorCodeCandidate,
  resolveAicoErrorMessage,
} from '@/business/client/resolveAicoErrorMessage';
import { PiTokenIcon } from '@/features/AicoBilling/PiTokenIcon';

import {
  actionError,
  compactCredit,
  compactPiNumber,
  companionUnit,
  type CreditUnit,
  formatCredit,
  parseAmount,
} from './policy';
import { orgStyles } from './styles';
import type { Period } from './types';

const styles = stylex.create({
  mutedValue: {
    color: cssVar.colorTextTertiary,
    fontSize: 12,
  },
});

export const PersonAvatar = ({ name, size = 28 }: { name: string; size?: number }) => (
  <span
    aria-hidden
    style={{
      alignItems: 'center',
      backgroundColor: cssVar.colorFillSecondary,
      borderRadius: '50%',
      color: cssVar.colorTextSecondary,
      display: 'inline-flex',
      flex: 'none',
      fontSize: Math.round(size * 0.42),
      fontWeight: 500,
      height: size,
      justifyContent: 'center',
      lineHeight: 1,
      width: size,
    }}
  >
    {[...name.trim()][0]?.toUpperCase() ?? '?'}
  </span>
);

export const creditSummary = (
  micro: number | string,
  language: string,
  unit: CreditUnit,
  iconSize = 14,
) => {
  if (unit === 'pi') {
    return (
      <span
        title={formatCredit(micro, language, unit)}
        style={{
          alignItems: 'center',
          display: 'inline-flex',
          gap: 4,
        }}
      >
        <bdi dir="ltr">{compactPiNumber(micro, language)}</bdi>
        <PiTokenIcon size={iconSize} />
      </span>
    );
  }
  return (
    <bdi dir="ltr" title={formatCredit(micro, language, unit)}>
      {compactCredit(micro, language, unit)}
    </bdi>
  );
};

export const DualCredit = ({
  micro,
  unit,
  showCompanion = true,
  strong,
  fontSize,
}: {
  fontSize?: number;
  micro: number | string;
  showCompanion?: boolean;
  strong?: boolean;
  unit: CreditUnit;
}) => {
  const { i18n } = useTranslation('aico');
  const alt = companionUnit(unit);
  return (
    <Flexbox gap={2} style={{ minWidth: 0 }}>
      <Text fontSize={fontSize} strong={strong}>
        {creditSummary(micro, i18n.language, unit, fontSize && fontSize >= 20 ? 18 : 14)}
      </Text>
      {showCompanion && (
        <span {...stylex.props(styles.mutedValue)}>
          {creditSummary(micro, i18n.language, alt, 12)}
        </span>
      )}
    </Flexbox>
  );
};

export const BudgetBar = ({
  limit,
  used,
  unit,
  showCompanion = false,
}: {
  limit: number;
  showCompanion?: boolean;
  unit: CreditUnit;
  used: number | null;
}) => {
  const { t, i18n } = useTranslation('aico');
  const pct = limit > 0 && used !== null ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const strokeColor =
    pct >= 90 ? cssVar.colorWarning : pct > 0 ? cssVar.colorInfo : cssVar.colorFillSecondary;
  return (
    <Flexbox gap={4} style={{ minWidth: 140 }}>
      <Flexbox horizontal align="baseline" gap={8} justify="space-between" wrap="wrap">
        <Text strong fontSize={13}>
          {used === null ? (
            creditSummary(limit, i18n.language, unit, 13)
          ) : (
            <span style={{ alignItems: 'center', display: 'inline-flex', gap: 4 }}>
              {creditSummary(used, i18n.language, unit, 13)}
              <span>/</span>
              {creditSummary(limit, i18n.language, unit, 13)}
            </span>
          )}
        </Text>
        {used !== null && limit > 0 && (
          <Text fontSize={11} type="secondary">
            {(pct / 100).toLocaleString(i18n.language, { style: 'percent' })}
          </Text>
        )}
      </Flexbox>
      {limit > 0 && used !== null && (
        <Progress
          aria-label={t('org.columns.used')}
          percent={pct}
          showInfo={false}
          size="small"
          strokeColor={strokeColor}
        />
      )}
      {showCompanion && limit > 0 && (
        <span {...stylex.props(styles.mutedValue)}>
          {creditSummary(limit, i18n.language, companionUnit(unit))}
        </span>
      )}
    </Flexbox>
  );
};

export const Panel = ({
  title,
  description,
  extra,
  children,
  bleed,
  className,
}: {
  bleed?: boolean;
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  extra?: ReactNode;
  title: ReactNode;
}) => (
  <Surface
    bleed={bleed}
    className={className ? `${orgStyles.surface} ${className}` : orgStyles.surface}
    description={description ? <span className={orgStyles.hint}>{description}</span> : undefined}
    extra={extra}
    title={<span className={orgStyles.h2}>{title}</span>}
  >
    {bleed ? (
      children
    ) : (
      <Flexbox gap={12} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {children}
      </Flexbox>
    )}
  </Surface>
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
    <Flexbox gap={4} style={{ minWidth: 0 }}>
      <Input
        aria-invalid={invalid}
        className={orgStyles.ltrInput}
        dir="ltr"
        inputMode={unit === 'usd' ? 'decimal' : 'numeric'}
        label={label ?? t(unit === 'usd' ? 'org.amountUsd' : 'org.amountPi')}
        value={value}
        onChange={({ target }) =>
          onChange(
            unit === 'usd' && i18n.language.startsWith('fr')
              ? target.value.replace(',', '.')
              : target.value,
          )
        }
      />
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
  size?: 'small' | 'middle' | 'large';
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
  size,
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
        size={size}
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
        <div className={orgStyles.searchField}>
          <Input
            allowClear
            aria-label={t('workspace.search')}
            placeholder={t('workspace.search')}
            prefix={<Icon icon={SearchIcon} size={15} />}
            value={query}
            onChange={(event) => {
              setPage(1);
              setQuery(event.target.value);
            }}
            onClear={() => {
              setPage(1);
              setQuery('');
            }}
          />
        </div>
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
