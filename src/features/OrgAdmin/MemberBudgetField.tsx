import { Flexbox, Input, Text } from '@lobehub/ui';
import { Form, type FormInstance, useWatch } from '@lobehub/ui/form';
import { useTranslation } from 'react-i18next';

import { type CreditUnit, formatCredit, parseAmount } from '@/features/OrgWorkspace/policy';
import { orgStyles } from '@/features/OrgWorkspace/styles';

export interface MemberBudgetValues {
  amountPi?: string;
  amountUsd?: string;
  orgMemberId?: string;
  period?: 'daily' | 'weekly' | 'monthly';
}

// Keep independent fields so a stale amount cannot be reinterpreted in another unit.
export const budgetField = (unit: CreditUnit) => (unit === 'usd' ? 'amountUsd' : 'amountPi');
export const budgetHint = (unit: CreditUnit) =>
  unit === 'usd' ? 'org.usdAmountStep' : 'org.tokenAmountStep';
export const budgetMicro = (values: MemberBudgetValues, unit: CreditUnit, language: string) => {
  const raw = values[budgetField(unit)] ?? '';
  const decimalComma = unit === 'usd' && language.startsWith('fr');
  return parseAmount(decimalComma ? raw.replace(',', '.') : raw, unit) || undefined;
};

interface MemberBudgetFieldProps {
  form: FormInstance<MemberBudgetValues>;
  readOnly: boolean;
  unit: CreditUnit;
}

export const MemberBudgetField = ({ form, readOnly, unit }: MemberBudgetFieldProps) => {
  const { t, i18n } = useTranslation('aico');
  const field = budgetField(unit);
  const raw = useWatch(form, field);
  const micro = budgetMicro({ [field]: raw }, unit, i18n.language);

  return (
    <Flexbox gap={4} style={{ minWidth: 140 }}>
      <Form.Field
        required
        key={field}
        label={t(unit === 'usd' ? 'org.amountUsd' : 'org.amountPi')}
        name={field}
        style={{ marginBottom: 0 }}
      >
        <Input
          className={orgStyles.ltrInput}
          dir="ltr"
          disabled={readOnly}
          inputMode={unit === 'usd' ? 'decimal' : 'numeric'}
          style={{ width: '100%' }}
        />
      </Form.Field>
      <Text type={raw && !micro ? 'danger' : 'secondary'}>
        {micro ? (
          <bdi dir="ltr">{formatCredit(micro, i18n.language, unit)}</bdi>
        ) : (
          t(budgetHint(unit))
        )}
      </Text>
    </Flexbox>
  );
};
