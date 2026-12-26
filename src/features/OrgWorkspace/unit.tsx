'use client';

import { Flexbox, Segmented } from '@lobehub/ui';
import { createContext, type ReactNode, use, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { PiTokenIcon } from '@/features/AicoBilling/PiTokenIcon';

import { type CreditUnit } from './policy';

interface OrgUnitContextValue {
  canToggle: boolean;
  setUnit: (next: CreditUnit) => void;
  unit: CreditUnit;
}

const OrgUnitContext = createContext<OrgUnitContextValue>({
  canToggle: false,
  setUnit: () => undefined,
  unit: 'pi',
});

export const readStoredDisplayUnit = (
  storageKey: string,
  storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined'
    ? undefined
    : localStorage,
): CreditUnit | null => {
  try {
    const raw = storage?.getItem(storageKey);
    return raw === 'usd' || raw === 'pi' ? raw : null;
  } catch {
    return null;
  }
};

export const resolveInitialDisplayUnit = (
  canToggle: boolean,
  storageKey: string,
  storage?: Pick<Storage, 'getItem'>,
): CreditUnit => (canToggle ? (readStoredDisplayUnit(storageKey, storage) ?? 'usd') : 'pi');

export const persistDisplayUnit = (
  canToggle: boolean,
  storageKey: string,
  next: CreditUnit,
  storage: Pick<Storage, 'setItem'> | undefined = typeof localStorage === 'undefined'
    ? undefined
    : localStorage,
): CreditUnit => {
  if (!canToggle) return 'pi';
  try {
    storage?.setItem(storageKey, next);
  } catch {
    /* Storage can be unavailable in private mode. */
  }
  return next;
};

export const OrgUnitProvider = ({
  canToggle,
  children,
  storageKey,
}: {
  canToggle: boolean;
  children: ReactNode;
  storageKey: string;
}) => {
  const [stored, setStored] = useState<CreditUnit>(() =>
    resolveInitialDisplayUnit(canToggle, storageKey),
  );

  const setUnit = useCallback(
    (next: CreditUnit) => {
      if (!canToggle) return;
      setStored(persistDisplayUnit(canToggle, storageKey, next));
    },
    [canToggle, storageKey],
  );

  const value = useMemo<OrgUnitContextValue>(
    () => ({
      canToggle,
      setUnit,
      unit: canToggle ? stored : 'pi',
    }),
    [canToggle, setUnit, stored],
  );

  return <OrgUnitContext value={value}>{children}</OrgUnitContext>;
};

export const useOrgDisplayUnit = () => use(OrgUnitContext);

export const UnitSwitcher = () => {
  const { canToggle, setUnit, unit } = useOrgDisplayUnit();
  const { t } = useTranslation('aico');
  if (!canToggle) return null;
  return (
    <Segmented<CreditUnit>
      aria-label={t('workspace.unitSwitcher')}
      size="small"
      value={unit}
      options={[
        { label: '$', value: 'usd' },
        {
          label: (
            <Flexbox horizontal align="center" gap={4}>
              <PiTokenIcon size={13} />
              <span>π</span>
            </Flexbox>
          ),
          value: 'pi',
        },
      ]}
      onChange={(next) => setUnit(next as CreditUnit)}
    />
  );
};
