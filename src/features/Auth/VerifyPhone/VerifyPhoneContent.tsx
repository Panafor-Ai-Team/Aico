import { Button, Flexbox, Input, Text } from '@lobehub/ui';
import { Form, useForm } from '@lobehub/ui/form';
import { type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';

import { OtpCodeInput } from '@/features/Auth/OtpCodeInput';
import { isValidIranianPhoneNumber } from '@/libs/better-auth/phone';

import { useVerifyPhone } from './useVerifyPhone';

const FIELD_STYLE: CSSProperties = { gap: 0, paddingBlock: '0 16px' };

interface VerifyPhoneContentProps {
  callbackUrl: string;
}

export const VerifyPhoneContent = ({ callbackUrl }: VerifyPhoneContentProps) => {
  const { t } = useTranslation('auth');
  const {
    handleBackToPhone,
    handleResend,
    handleSendOtp,
    handleVerify,
    loading,
    phoneDisplay,
    resending,
    step,
  } = useVerifyPhone({ callbackUrl });
  const phoneForm = useForm<{ phoneNumber: string }>({
    initialValues: { phoneNumber: '' },
    onSubmit: (values) => {
      void handleSendOtp(values);
    },
  });
  const otpForm = useForm<{ code: string }>({
    initialValues: { code: '' },
    onSubmit: (values) => {
      void handleVerify(values);
    },
  });

  if (step === 'otp') {
    return (
      <Flexbox gap={16}>
        <Text type="secondary">
          {t('betterAuth.verifyPhone.otp.description', { phone: phoneDisplay })}
        </Text>
        <Form form={otpForm} gap={0} layout="vertical" variant="plain">
          <Form.Field
            name="code"
            style={FIELD_STYLE}
            validate={(value: string) => {
              if (!value) return t('betterAuth.verifyPhone.otp.required');
              if (value.length !== 6) return t('betterAuth.verifyPhone.otp.length');
            }}
          >
            <OtpCodeInput autoFocus />
          </Form.Field>
          <Button block htmlType="submit" loading={loading} size="large" type="primary">
            {t('betterAuth.verifyPhone.otp.submit')}
          </Button>
        </Form>
        <Button block loading={resending} size="large" type="default" onClick={handleResend}>
          {t('betterAuth.verifyPhone.otp.resend')}
        </Button>
        <Button
          block
          size="large"
          type="text"
          onClick={() => {
            otpForm.resetField('code');
            handleBackToPhone();
          }}
        >
          {t('betterAuth.verifyPhone.otp.changePhone')}
        </Button>
      </Flexbox>
    );
  }

  return (
    <Form form={phoneForm} gap={0} layout="vertical" variant="plain">
      <Form.Field
        name="phoneNumber"
        style={FIELD_STYLE}
        validate={(value: string) => {
          if (!value) return t('betterAuth.verifyPhone.phone.required');
          if (!isValidIranianPhoneNumber(value)) {
            return t('betterAuth.verifyPhone.phone.invalid');
          }
        }}
      >
        <Input
          autoFocus
          autoComplete="tel"
          dir="ltr"
          inputMode="tel"
          placeholder={t('betterAuth.verifyPhone.phone.placeholder')}
          size="large"
        />
      </Form.Field>
      <Button block htmlType="submit" loading={loading} size="large" type="primary">
        {t('betterAuth.verifyPhone.phone.submit')}
      </Button>
    </Form>
  );
};
