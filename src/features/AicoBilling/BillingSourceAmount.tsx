import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';

import { type CreditUnit, formatCredit } from '@/features/OrgWorkspace/policy';

import { formatRemainingPi } from './piToken';
import { PiAmount } from './PiTokenIcon';
import type { AicoBillingSource } from './types';

export const remainingLabel = (
  source: AicoBillingSource,
  language: string,
  unit: CreditUnit | undefined,
) => {
  if (!unit) return '—';
  return unit === 'usd'
    ? (source.remainingEstimated ? '≈ ' : '') +
        formatCredit(source.remainingMicroUsd, language, unit)
    : formatRemainingPi(source.remainingPi, source.remainingEstimated);
};

export const BillingSourceAmount = ({
  source,
  unit,
  ...props
}: {
  className?: string;
  iconSize?: number;
  source: AicoBillingSource;
  style?: CSSProperties;
  unit: CreditUnit | undefined;
}) => {
  const { i18n } = useTranslation('aico');
  return unit === 'pi' ? (
    <PiAmount {...props} estimated={source.remainingEstimated} value={source.remainingPi} />
  ) : (
    <bdi className={props.className} dir="ltr" style={props.style}>
      {remainingLabel(source, i18n.language, unit)}
    </bdi>
  );
};
