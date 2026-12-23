import { Button, Flexbox, Input, Text } from '@lobehub/ui';
import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { type CreditUnit } from '@/features/OrgWorkspace/policy';
import { type ReportQuery, type ReportScope } from '@/services/orgReporting';

import { localDay, reportPreset, validRange } from './dates';

export type ReportProps = ReportScope & { unit?: CreditUnit; zone?: string | null };

export const DateRange = ({
  scope: { unit: _unit, zone, ...scope },
  children,
}: {
  scope: ReportProps;
  children: (query: ReportQuery, select: (from: string, to: string) => void) => ReactNode;
}) => {
  const { i18n, t } = useTranslation('orgReporting');
  const [params, setParams] = useSearchParams();
  const todayZone = zone || 'Asia/Tehran';
  const fallback = reportPreset('week', i18n.language, todayZone);
  const from = params.get('from') ?? fallback.from;
  const to = params.get('to') ?? fallback.to;
  const select = (start: string, end: string) => {
    const next = new URLSearchParams(params);
    next.set('from', start);
    next.set('to', end);
    setParams(next);
  };
  const valid = validRange(from, to);
  return (
    <>
      <Flexbox horizontal gap={8} wrap="wrap">
        {(['week', 'month', 'previous', 'quarter'] as const).map((preset) => {
          const range = reportPreset(preset, i18n.language, todayZone);
          return (
            <Button
              aria-pressed={range.from === from && range.to === to}
              key={preset}
              type={range.from === from && range.to === to ? 'default' : 'text'}
              onClick={() => select(range.from, range.to)}
            >
              {t(`date.${preset}`)}
            </Button>
          );
        })}
      </Flexbox>
      <Flexbox horizontal align="center" gap={12} wrap="wrap">
        <label>
          {t('date.from')}
          <Input dir="ltr" type="date" value={from} onChange={(e) => select(e.target.value, to)} />
        </label>
        <label>
          {t('date.to')}
          <Input dir="ltr" type="date" value={to} onChange={(e) => select(from, e.target.value)} />
        </label>
        {valid && (
          <Text type="secondary">
            {localDay(from, i18n.language)} – {localDay(to, i18n.language)} · {todayZone}
          </Text>
        )}
      </Flexbox>
      {valid ? (
        children({ ...scope, from, to }, select)
      ) : (
        <Text role="alert" type="danger">
          {t('date.invalid')}
        </Text>
      )}
    </>
  );
};
