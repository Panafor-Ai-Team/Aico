import { Flexbox, InputNumber, Text } from '@lobehub/ui';
import { Form, type FormInstance, useWatch } from '@lobehub/ui/form';
import { useTranslation } from 'react-i18next';

import { groupedNumberInputProps } from '@/features/AicoBilling/groupedNumberInput';
import { formatPiTokens, piTokensToBilledUsdString } from '@/features/AicoBilling/piToken';

export interface MemberBudgetValues {
  amountPi?: number;
  orgMemberId?: string;
  period?: 'daily' | 'weekly' | 'monthly';
}

interface MemberBudgetFieldProps {
  form: FormInstance<MemberBudgetValues>;
  readOnly: boolean;
}

export const MemberBudgetField = ({ form, readOnly }: MemberBudgetFieldProps) => {
  const { t } = useTranslation('aico');
  const tokens = useWatch(form, 'amountPi');
  const usd = piTokensToBilledUsdString(Number(tokens));

  return (
    <Flexbox gap={4} style={{ minWidth: 140 }}>
      <Form.Field required label={t('org.amountPi')} name="amountPi" style={{ marginBottom: 0 }}>
        <InputNumber
          {...groupedNumberInputProps}
          disabled={readOnly}
          min={0}
          step={1000}
          style={{ width: '100%' }}
        />
      </Form.Field>
      <Text type={tokens != null && !usd ? 'danger' : 'secondary'}>
        {usd ? (
          <bdi dir="ltr">
            {formatPiTokens(tokens)} ≈ {'$' + usd}
          </bdi>
        ) : (
          t('org.tokenAmountStep')
        )}
      </Text>
    </Flexbox>
  );
};
