import { Button, Flexbox, Icon, Input, Tag, Text } from '@lobehub/ui';
import { CalendarDaysIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { type CreditUnit } from '@/features/OrgWorkspace/policy';
import { orgStyles } from '@/features/OrgWorkspace/styles';
import { type ReportQuery, type ReportScope } from '@/services/orgReporting';

import { localDay, reportPreset, validRange } from './dates';

export type ReportProps = ReportScope & { unit?: CreditUnit; zone?: string | null };

const presetKeys = ['week', 'month', 'previous', 'quarter'] as const;

export const useReportRange = (zone?: string | null) => {
  const { i18n } = useTranslation('orgReporting');
  const [params, setParams] = useSearchParams();
  const [showCustom, setShowCustom] = useState(false);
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
  const presets = presetKeys.map((preset) => {
    const range = reportPreset(preset, i18n.language, todayZone);
    return { from: range.from, preset, to: range.to };
  });
  const matchesPreset = presets.some((preset) => preset.from === from && preset.to === to);
  return { from, matchesPreset, presets, select, setShowCustom, showCustom, to, valid };
};

export type ReportRange = ReturnType<typeof useReportRange>;

export const DateRange = ({
  scope: { unit: _unit, zone, ...scope },
  children,
}: {
  children: (query: ReportQuery, select: (from: string, to: string) => void) => ReactNode;
  scope: ReportProps;
}) => {
  const { i18n, t } = useTranslation('orgReporting');
  const { from, matchesPreset, presets, select, setShowCustom, showCustom, to, valid } =
    useReportRange(zone);

  return (
    <Flexbox gap={12}>
      <Flexbox horizontal align="center" gap={8} justify="space-between" wrap="wrap">
        <Flexbox horizontal align="center" gap={6} wrap="wrap">
          {presets.map((preset) => {
            const active = preset.from === from && preset.to === to;
            return (
              <Button
                aria-pressed={active}
                key={preset.preset}
                size="small"
                type={active ? 'default' : 'text'}
                onClick={() => {
                  setShowCustom(false);
                  select(preset.from, preset.to);
                }}
              >
                {t(`date.${preset.preset}`)}
              </Button>
            );
          })}
          <Button
            aria-pressed={showCustom || !matchesPreset}
            icon={<Icon icon={CalendarDaysIcon} size={14} />}
            size="small"
            type={showCustom || !matchesPreset ? 'default' : 'text'}
            onClick={() => setShowCustom((prev) => !prev)}
          >
            {t('date.from')} / {t('date.to')}
          </Button>
        </Flexbox>
        {valid && (
          <Tag size="small">
            {localDay(from, i18n.language)} – {localDay(to, i18n.language)}
          </Tag>
        )}
      </Flexbox>
      {(showCustom || !matchesPreset) && (
        <Flexbox horizontal align="end" gap={12} wrap="wrap">
          <div className={orgStyles.dateField}>
            <Input
              className={orgStyles.ltrInput}
              dir="ltr"
              label={t('date.from')}
              type="date"
              value={from}
              onChange={(e) => select(e.target.value, to)}
            />
          </div>
          <div className={orgStyles.dateField}>
            <Input
              className={orgStyles.ltrInput}
              dir="ltr"
              label={t('date.to')}
              type="date"
              value={to}
              onChange={(e) => select(from, e.target.value)}
            />
          </div>
        </Flexbox>
      )}
      {valid ? (
        children({ ...scope, from, to }, select)
      ) : (
        <Text role="alert" type="danger">
          {t('date.invalid')}
        </Text>
      )}
    </Flexbox>
  );
};
